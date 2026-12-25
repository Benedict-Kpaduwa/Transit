import CoreLocation
import Foundation
import Observation
import UIKit

/// Follows the rider through the trip they started.
@MainActor
@Observable
final class TripGuide {
    private struct Saved: Codable {
        let route: TripRoute
        let destination: PlaceRef
        var progress: Guidance.Progress
    }

    private static let key = "trip"
    private static let tick = 3.0
    private static let refreshEvery = 20.0
    /// Fixes stop coming underground. After this the last one says nothing
    /// about where they are now, and guidance goes by the clock.
    private static let fixLasts = 60.0

    private let location: LocationManager
    private let lockScreen = TripActivityController()
    private var saved: Saved?
    private var live: [String: LiveTrip] = [:]
    private var loop: Task<Void, Never>?
    private var scheduled: [String: Date] = [:]
    private var delivered: [String: Date] = [:]
    private var lastProblem: String?

    private(set) var advice: Guidance.Advice?
    private(set) var hasLocation = false

    var route: TripRoute? { saved?.route }
    var destination: PlaceRef? { saved?.destination }
    var isActive: Bool { saved != nil }

    /// Where to look for another way from, when there is no fix: the start of this leg.
    var fallbackOrigin: PlaceRef? {
        guard let saved, saved.route.segments.indices.contains(saved.progress.leg),
              let place = saved.route.segments[saved.progress.leg].from, let c = place.coordinate
        else { return nil }
        return PlaceRef(name: place.name ?? String(localized: "Last stop"), subtitle: "", coordinate: c)
    }

    init(location: LocationManager) {
        self.location = location
    }

    func start(_ route: TripRoute, to destination: PlaceRef) {
        stop()
        saved = Saved(route: route, destination: destination, progress: .init())
        store()
        Task {
            await Notifier.askPermission()
            // Reminders set before permission was given were dropped.
            scheduled = [:]
            evaluate()
        }
        run()
    }

    /// Pick up a trip that was under way when the app was closed.
    func resume() {
        guard saved == nil, let data = UserDefaults.standard.data(forKey: Self.key),
              let found = try? JSONDecoder.api.decode(Saved.self, from: data) else { return }
        let end = found.route.summary.arriveAt ?? .distantPast
        guard end.timeIntervalSinceNow > -30 * 60 else {
            lockScreen.end()
            UserDefaults.standard.removeObject(forKey: Self.key)
            return
        }
        saved = found
        lockScreen.resume()
        run()
    }

    func stop() {
        loop?.cancel()
        loop = nil
        if saved != nil { location.followTrip(false) }
        saved = nil
        live = [:]
        advice = nil
        scheduled = [:]
        delivered = [:]
        lastProblem = nil
        lockScreen.end()
        UserDefaults.standard.removeObject(forKey: Self.key)
        Task {
            await Notifier.cancelAllReminders()
            // A new trip may have started while those were being looked up.
            if isActive { scheduled = [:]; evaluate() }
        }
    }

    private func run() {
        location.followTrip(true)
        evaluate()
        loop = Task { [weak self] in
            var refreshed = Date.distantPast
            while !Task.isCancelled {
                if Date().timeIntervalSince(refreshed) > Self.refreshEvery {
                    refreshed = Date()
                    await self?.refresh()
                }
                guard !Task.isCancelled, let self else { return }
                self.evaluate()
                try? await Task.sleep(for: .seconds(Self.tick))
            }
        }
    }

    private func refresh() async {
        guard let saved else { return }
        for ride in saved.route.segments.dropFirst(saved.progress.leg) {
            guard let id = ride.tripId, let near = ride.departureTime else { continue }
            let status = try? await APIClient.shared.liveTrip(id, near: near)
            guard !Task.isCancelled else { return }
            // On a failed request the last known times are better than none.
            if let status { live[id] = status }
        }
    }

    private func evaluate() {
        guard var current = saved else { return }
        let fix = location.location.flatMap {
            $0.horizontalAccuracy <= 150 && $0.timestamp.timeIntervalSinceNow > -Self.fixLasts ? $0 : nil
        }
        hasLocation = fix != nil
        let situation = Guidance.Situation(route: current.route, live: live, location: fix, now: Date())

        if current.progress.startedFrom == nil, !current.progress.setOff { current.progress.startedFrom = fix }
        current.progress = Guidance.advance(current.progress, situation)
        if current.progress != saved?.progress {
            saved = current
            store()
        }
        let next = Guidance.describe(current.progress, situation)
        if next != advice {
            // Said aloud when what to do changes, not each time a minute goes by.
            if next.phase != advice?.phase || next.urgency != advice?.urgency || next.leg != advice?.leg {
                UIAccessibility.post(notification: .announcement, argument: "\(next.headline). \(next.detail)")
            }
            advice = next
        }
        if next.phase == .arrived { lockScreen.end(next) } else { lockScreen.show(next, destination: current.destination.name) }

        if next.phase == .problem {
            if lastProblem != next.headline {
                Notifier.send("trip-problem", title: next.headline, body: next.detail)
            }
            lastProblem = next.headline
        } else {
            lastProblem = nil
        }
        remind(Guidance.reminders(current.progress, situation))

        if next.phase == .arrived {
            // Nothing left to follow; the card stays until they close it.
            loop?.cancel()
            location.followTrip(false)
            UserDefaults.standard.removeObject(forKey: Self.key)
        }
    }

    /// Keep iOS's pending notifications in line with the latest times.
    private func remind(_ reminders: [Guidance.Reminder]) {
        let now = Date()
        for (key, at) in scheduled where at <= now {
            delivered[key] = at
            scheduled[key] = nil
        }
        let wanted = Set(reminders.map(\.key))
        let dropped = scheduled.keys.filter { !wanted.contains($0) }
        Notifier.cancelReminders(dropped)
        dropped.forEach { scheduled[$0] = nil }

        for reminder in reminders {
            // Told once already; only a real change is worth telling again.
            if let told = delivered[reminder.key], reminder.at.timeIntervalSince(told) < 120 { continue }
            if let set = scheduled[reminder.key], abs(set.timeIntervalSince(reminder.at)) < 15 { continue }
            scheduled[reminder.key] = reminder.at
            Notifier.schedule(reminder)
        }
    }

    private func store() {
        UserDefaults.standard.set(try? JSONEncoder().encode(saved), forKey: Self.key)
    }
}
