import ActivityKit
import SwiftUI
import WidgetKit

@main
struct TripWidgets: WidgetBundle {
    var body: some Widget { TripWidget() }
}

/// What to do next on the trip under way, on the lock screen and in the Dynamic Island.
struct TripWidget: Widget {
    /// White reads on both at 7:1 or better.
    private static func background(_ urgent: Bool) -> Color {
        urgent ? Color(red: 0.55, green: 0.17, blue: 0) : Color(red: 0.12, green: 0.12, blue: 0.14)
    }

    var body: some WidgetConfiguration {
        ActivityConfiguration(for: TripActivity.self) { context in
            LockScreen(destination: context.attributes.destination, state: context.state, stale: context.isStale)
                .activityBackgroundTint(Self.background(context.state.urgent && !context.isStale))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: state.icon).font(.title2).accessibilityHidden(true)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Countdown(due: state.due).font(.title2.bold()).frame(maxWidth: 90)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(state.label).font(.headline)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text(context.isStale ? String(localized: "Open the app for the latest.") : state.detail).font(.subheadline)
                }
            } compactLeading: {
                Image(systemName: state.icon).accessibilityLabel(state.label)
            } compactTrailing: {
                Countdown(due: state.due).frame(maxWidth: 48)
            } minimal: {
                Image(systemName: state.icon).accessibilityLabel(state.label)
            }
        }
    }
}

private struct LockScreen: View {
    let destination: String
    let state: TripActivity.ContentState
    let stale: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: state.icon).accessibilityHidden(true)
                Text(state.label).lineLimit(2).minimumScaleFactor(0.7)
                Spacer(minLength: 0)
                Countdown(due: state.due).frame(maxWidth: 100)
            }
            .font(.title3.bold())
            Text(state.detail).font(.subheadline).lineLimit(2)
            Text(stale ? String(localized: "May be out of date. Open the app for the latest.")
                 : [destination, state.arrive.map { String(localized: "arrive \($0)") }].compactMap { $0 }.joined(separator: ", "))
                .font(.caption)
        }
        .foregroundStyle(.white)
        .padding()
        .accessibilityElement(children: .combine)
    }
}

/// Counts down by itself, with no updates from the app.
private struct Countdown: View {
    let due: Date?

    var body: some View {
        if let due {
            Text(timerInterval: Date()...max(due, Date()), countsDown: true)
                .monospacedDigit()
                .multilineTextAlignment(.trailing)
        }
    }
}
