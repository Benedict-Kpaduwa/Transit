import BackgroundTasks
import Foundation
import UserNotifications

/// Notifications sent by the phone itself. No push server is involved.
enum Notifier {
    private static var center: UNUserNotificationCenter { .current() }
    private static let tripPrefix = "trip-"

    /// Asks the first time only; afterwards iOS answers from the rider's settings.
    @discardableResult
    static func askPermission() async -> Bool {
        (try? await center.requestAuthorization(options: [.alert, .sound])) ?? false
    }

    static func send(_ id: String, title: String, body: String) {
        add(id, title: title, body: body, trigger: nil)
    }

    static func schedule(_ reminder: Guidance.Reminder) {
        let wait = reminder.at.timeIntervalSinceNow
        guard wait > 0 else { return }
        add(tripPrefix + reminder.key, title: reminder.title, body: reminder.body,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false))
    }

    static func cancelReminders(_ keys: [String]) {
        center.removePendingNotificationRequests(withIdentifiers: keys.map { tripPrefix + $0 })
    }

    /// Every trip reminder, including any set before the app was last closed.
    static func cancelAllReminders() async {
        cancel(await pending(prefix: tripPrefix))
    }

    /// Replaces one with the same id. Goes out at once if the time has passed.
    static func schedule(_ id: String, at: Date, title: String, body: String) {
        let wait = at.timeIntervalSinceNow
        add(id, title: title, body: body,
            trigger: wait > 0 ? UNTimeIntervalNotificationTrigger(timeInterval: wait, repeats: false) : nil)
    }

    static func pending(prefix: String) async -> [String] {
        await center.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(prefix) }
    }

    static func cancel(_ ids: some Sequence<String>) {
        center.removePendingNotificationRequests(withIdentifiers: Array(ids))
    }

    static func isBlocked() async -> Bool {
        await center.notificationSettings().authorizationStatus == .denied
    }

    /// Show notifications while the app is open as well.
    static func showInApp() { center.delegate = InAppNotifications.shared }

    private static func add(_ id: String, title: String, body: String, trigger: UNNotificationTrigger?) {
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        center.add(UNNotificationRequest(identifier: id, content: content, trigger: trigger))
    }
}

private final class InAppNotifications: NSObject, UNUserNotificationCenterDelegate {
    static let shared = InAppNotifications()

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }
}

/// Checks watched routes and the commute while the app is closed. iOS decides
/// when that happens, from how often the app is used; it can be hours apart.
enum DisruptionCheck {
    /// Also listed in project.yml.
    static let taskID = "com.benedictkpaduwa.calgarytransit.alerts"

    @MainActor
    private static func isWanted(_ saved: SavedStore) -> Bool {
        !saved.routes.isEmpty || saved.commute?.remind == true
    }

    @MainActor
    static func scheduleNext(for saved: SavedStore) {
        guard isWanted(saved) else {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: taskID)
            return
        }
        let request = BGAppRefreshTaskRequest(identifier: taskID)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 20 * 60)
        try? BGTaskScheduler.shared.submit(request)  // refused in the simulator
    }

    @MainActor
    static func run(for saved: SavedStore) async {
        scheduleNext(for: saved)
        if saved.commute?.remind == true { await CommuteKeeper(saved: saved).refresh(inBackground: true) }
        guard !saved.routes.isEmpty, let alerts = try? await APIClient.shared.alerts() else { return }
        for alert in saved.takeNew(alerts) {
            let affected = saved.routes.filter { alert.routes.contains($0.route) }.map(\.name)
            Notifier.send("alert-\(alert.id)", title: "\(affected.joined(separator: ", ")): \(alert.title)",
                          body: alert.description ?? "")
        }
    }
}
