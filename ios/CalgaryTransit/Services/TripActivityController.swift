import ActivityKit
import Foundation

/// Keeps the lock screen in step with the guide. The app updates it itself, so
/// no push server is involved. Riders can turn it off in iOS Settings.
@MainActor
final class TripActivityController {
    /// Past this without an update, the lock screen says it may be out of date.
    private static let freshFor = 180.0

    private var activity: Activity<TripActivity>?
    private var shown: TripActivity.ContentState?
    private var updated = Date.distantPast

    func show(_ advice: Guidance.Advice, destination: String) {
        let state = TripActivity.ContentState(advice)
        // The same thing again still counts as news now and then: it's still true.
        guard state != shown || Date().timeIntervalSince(updated) > Self.freshFor / 3 else { return }
        let content = ActivityContent(state: state, staleDate: Date(timeIntervalSinceNow: Self.freshFor))
        if let activity {
            Task { await activity.update(content) }
        } else {
            guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
            activity = try? Activity.request(attributes: TripActivity(destination: destination), content: content)
            guard activity != nil else { return }
        }
        shown = state
        updated = Date()
    }

    /// Carry on with the one left from before the app was closed.
    func resume() {
        activity = Activity<TripActivity>.activities.first { $0.activityState == .active || $0.activityState == .stale }
    }

    /// `final` stays on the lock screen for a few minutes.
    func end(_ final: Guidance.Advice? = nil) {
        activity = nil
        shown = nil
        updated = .distantPast
        let content = final.map { ActivityContent(state: TripActivity.ContentState($0), staleDate: nil) }
        let old = Activity<TripActivity>.activities
        Task {
            for one in old {
                await one.end(content, dismissalPolicy: final == nil ? .immediate : .after(Date(timeIntervalSinceNow: 300)))
            }
        }
    }
}

extension TripActivity.ContentState {
    init(_ advice: Guidance.Advice) {
        self.init(icon: advice.icon, label: advice.label ?? advice.headline,
                  detail: advice.label == nil ? advice.detail : advice.labelDetail ?? advice.detail,
                  due: advice.label == nil ? nil : advice.due,
                  arrive: advice.phase == .arrived ? nil : advice.arriveAt?.cityTime,
                  urgent: advice.urgency == .now)
    }
}
