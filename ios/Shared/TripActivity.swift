import ActivityKit
import Foundation

/// The trip under way, as shown on the lock screen and in the Dynamic Island.
struct TripActivity: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var icon: String
        /// What `due` counts down to, e.g. "Red Line train leaves".
        var label: String
        var detail: String
        var due: Date?
        var arrive: String?
        var urgent: Bool
    }

    let destination: String
}
