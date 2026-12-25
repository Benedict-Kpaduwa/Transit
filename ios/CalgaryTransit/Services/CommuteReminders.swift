import Foundation
import Observation

/// "Time to leave" notifications for the commute, set on the phone ahead of time.
///
/// Two weeks of them go in at the usual times. Whenever the app gets to ask the
/// server, the next one is moved to match how things are running.
enum CommuteReminders {
    struct Planned: Equatable {
        let id: String
        let leave: Date
        let at: Date
        let title: String
        let body: String
    }

    private static let daysAhead = 14
    /// A smaller change than this isn't worth telling twice.
    private static let sameTime = 180.0

    private static func prefix(_ city: City) -> String { "commute:\(city.id):" }

    static func planned(_ commute: Commute, next: NextCommute?, now: Date, city: City = .current) -> [Planned] {
        guard commute.remind else { return [] }
        let calendar = city.calendar
        let today = calendar.startOfDay(for: now)
        return (0..<daysAhead).flatMap { offset -> [Planned] in
            guard let day = calendar.date(byAdding: .day, value: offset, to: today),
                  commute.days.contains((calendar.component(.weekday, from: day) + 5) % 7) else { return [] }
            return Commute.Direction.allCases.compactMap { direction in
                guard let leg = commute[direction], var leave = city.date(at: leg.leave, on: day) else { return nil }
                // Due at work just after midnight means leaving the day before.
                if direction == .work, leg.leave > commute.workBy {
                    leave = calendar.date(byAdding: .day, value: -1, to: leave) ?? leave
                }
                var body = String(localized: "\(leg.ride). Usual times: open the app to check.")
                if let next, next.direction == direction, let target = next.target,
                   calendar.isDate(target, inSameDayAs: day), !next.outdated {
                    // Nothing runs that day, a holiday perhaps.
                    guard let journey = next.journey, let ride = journey.rides.first else { return nil }
                    leave = journey.leaveAt
                    body = describe(journey, ride, cancelled: next.cancelled)
                }
                guard leave > now else { return nil }
                let parts = calendar.dateComponents([.year, .month, .day], from: day)
                return Planned(
                    id: prefix(city) + "\(direction.rawValue):\(parts.year!)-\(parts.month!)-\(parts.day!)",
                    leave: leave, at: leave - Double(commute.leadMinutes * 60),
                    title: direction == .work
                        ? String(localized: "Leave for work by \(leave.cityTime)")
                        : String(localized: "Leave for home by \(leave.cityTime)"),
                    body: body
                )
            }
        }
    }

    private static func describe(_ journey: CommuteJourney, _ ride: CommuteRide, cancelled: CommuteRide?) -> String {
        var text = String(localized: "\(ride.name) at \(ride.departs.cityTime) from \(ride.from).")
        if ride.realtime, ride.minutesLate >= 2 { text += " " + String(localized: "Running \(ride.minutesLate) min late.") }
        if let cancelled { text += " " + String(localized: "The \(cancelled.scheduled.cityTime) \(cancelled.name) is cancelled.") }
        if journey.late { text += " " + String(localized: "You'd arrive at \(journey.arriveAt.cityTime), later than you wanted.") }
        return text
    }

    /// Make iOS's pending notifications match.
    static func sync(_ commute: Commute?, next: NextCommute?) async {
        let city = City.current
        let prefix = prefix(city)
        let now = Date()
        let wanted = commute.map { planned($0, next: next, now: now, city: city) } ?? []
        let pending = Set(await Notifier.pending(prefix: prefix))
        let key = City.key("commute-reminders")
        var set = UserDefaults.standard.dictionary(forKey: key) as? [String: Double] ?? [:]

        Notifier.cancel(pending.subtracting(wanted.map(\.id)))
        for reminder in wanted {
            let told = set[reminder.id].map { !pending.contains(reminder.id)
                && abs($0 - reminder.leave.timeIntervalSince1970) < sameTime } ?? false
            if told { continue }
            // Too late for a reminder, unless one was still to come: then tell them now.
            if reminder.at <= now, !pending.contains(reminder.id) { continue }
            Notifier.schedule(reminder.id, at: reminder.at, title: reminder.title, body: reminder.body)
            set[reminder.id] = reminder.leave.timeIntervalSince1970
        }
        let ids = Set(wanted.map(\.id))
        UserDefaults.standard.set(set.filter { ids.contains($0.key) }, forKey: key)
    }

    /// Say so when the usual ride is cancelled, once.
    static func warn(_ commute: Commute, _ next: NextCommute) {
        guard commute.remind, let ride = next.cancelled else { return }
        let key = City.key("commute-cancelled")
        let id = "\(ride.tripId)@\(Int(ride.scheduled.timeIntervalSince1970))"
        guard UserDefaults.standard.string(forKey: key) != id else { return }
        UserDefaults.standard.set(id, forKey: key)
        let instead = next.journey.flatMap { journey in
            journey.rides.first.map { String(localized: "Leave by \(journey.leaveAt.cityTime) for the \($0.departs.cityTime) \($0.name).") }
        }
        Notifier.send("commute-cancelled", title: String(localized: "The \(ride.scheduled.cityTime) \(ride.name) is cancelled"),
                      body: instead ?? String(localized: "Nothing else is running for this trip."))
    }
}

/// The commute's next trip, kept up to date.
@MainActor
@Observable
final class CommuteKeeper {
    private let saved: SavedStore
    private(set) var next: NextCommute?
    private(set) var failed = false
    /// The commute that has already been worked out again, so it isn't tried forever.
    private var tried: Commute?

    init(saved: SavedStore) { self.saved = saved }

    func refresh(inBackground: Bool = false) async {
        guard var commute = saved.commute else {
            next = nil
            await CommuteReminders.sync(nil, next: nil)
            return
        }
        do {
            if commute.home != saved[.home] || commute.work != saved[.work] {
                commute = try await workOut(commute)
            }
            var found = try await APIClient.shared.nextCommute(commute)
            if found?.outdated == true, tried != commute {
                tried = commute
                commute = try await workOut(commute)
                found = try await APIClient.shared.nextCommute(commute)
            }
            // It may have been edited while we were asking.
            guard saved.commute == commute else { return }
            next = found
            failed = false
            if inBackground, let found { CommuteReminders.warn(commute, found) }
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
        }
        // Woken only for this and nothing heard: leave what is already set.
        if failed, inBackground { return }
        await CommuteReminders.sync(saved.commute, next: next)
    }

    /// Find the way again after an address changed or a stop disappeared.
    private func workOut(_ old: Commute) async throws -> Commute {
        guard let home = saved[.home], let work = saved[.work] else { return old }
        async let there = APIClient.shared.commuteOptions(.work, from: home, to: work, days: old.days, time: old.workBy)
        async let back = APIClient.shared.commuteOptions(.home, from: work, to: home, days: old.days, time: old.homeAt)
        var new = old
        new.toWork = Commute.Leg(try await there.first)
        new.toHome = Commute.Leg(try await back.first)
        new.home = home
        new.work = work
        guard saved.commute == old else { return old }
        saved.commute = new
        return new
    }
}
