import SwiftUI

extension EnvironmentValues {
    /// Starts over in another city.
    @Entry var switchCity: (City) -> Void = { _ in }
}

@main
struct CalgaryTransitApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    init() { Notifier.showInApp() }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(\.switchCity) { city in
                    model.guide.stop()
                    City.select(city)
                    model = AppModel()
                }
                .id(model.city)
        }
        .onChange(of: phase) { _, phase in
            if phase == .background { DisruptionCheck.scheduleNext(for: model.saved) }
        }
        .backgroundTask(.appRefresh(DisruptionCheck.taskID)) {
            await DisruptionCheck.run(for: model.saved)
        }
    }
}
