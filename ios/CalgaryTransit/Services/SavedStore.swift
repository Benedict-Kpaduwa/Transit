import Foundation
import Observation

/// A route whose disruptions the rider wants to hear about.
struct WatchedRoute: Codable, Hashable, Identifiable {
    let route: String      // as service alerts name it
    let name: String
    var id: String { route }
}

/// Everything the rider has saved. It stays on this phone: there are no accounts.
@MainActor
@Observable
final class SavedStore {
    private struct Contents: Codable {
        var home: PlaceRef?
        var work: PlaceRef?
        var stops: [StopRef] = []
        var routes: [WatchedRoute] = []
        var seenAlerts: [String] = []
        var stepFree = false
        // Optional, so that what was saved before it existed still loads.
        var commute: Commute?
    }

    enum Spot: String, Identifiable, CaseIterable {
        case home = "Home", work = "Work"
        var id: Self { self }
        /// The case names are only for the code.
        var name: String { self == .home ? String(localized: "Home") : String(localized: "Work") }
        var icon: String { self == .home ? "house.fill" : "briefcase.fill" }
    }

    private let key = City.key("saved")
    private let defaults: UserDefaults
    private var contents: Contents {
        didSet { defaults.set(try? JSONEncoder().encode(contents), forKey: key) }
    }

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        contents = defaults.data(forKey: key)
            .flatMap { try? JSONDecoder().decode(Contents.self, from: $0) } ?? Contents()
    }

    var stops: [StopRef] { contents.stops }
    var routes: [WatchedRoute] { contents.routes }
    var stepFree: Bool {
        get { contents.stepFree }
        set { contents.stepFree = newValue }
    }

    var commute: Commute? {
        get { contents.commute }
        set { contents.commute = newValue }
    }

    subscript(spot: Spot) -> PlaceRef? {
        get { spot == .home ? contents.home : contents.work }
        set { if spot == .home { contents.home = newValue } else { contents.work = newValue } }
    }

    func isSaved(_ stop: StopRef) -> Bool { contents.stops.contains { $0.id == stop.id } }
    func toggle(_ stop: StopRef) {
        if isSaved(stop) { contents.stops.removeAll { $0.id == stop.id } } else { contents.stops.append(stop) }
    }

    func isWatching(_ route: String) -> Bool { contents.routes.contains { $0.route == route } }
    func toggle(_ route: WatchedRoute) {
        if isWatching(route.route) {
            contents.routes.removeAll { $0.route == route.route }
        } else {
            contents.routes.append(route)
        }
    }

    func relevant(_ alerts: [ServiceAlert]) -> [ServiceAlert] {
        alerts.filter { $0.routes.contains(where: isWatching) }
    }

    /// The alerts on watched routes not seen before, which now count as seen.
    func takeNew(_ alerts: [ServiceAlert]) -> [ServiceAlert] {
        let current = relevant(alerts)
        let new = current.filter { !contents.seenAlerts.contains($0.id) }
        let ids = current.map(\.id)
        if ids != contents.seenAlerts { contents.seenAlerts = ids }
        return new
    }
}
