import SwiftUI

@main
struct CalgaryTransitApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
        }
        .onChange(of: phase) { _, phase in
            if phase == .background { DisruptionCheck.scheduleNext(for: model.saved) }
        }
        .backgroundTask(.appRefresh(DisruptionCheck.taskID)) {
            await DisruptionCheck.run(for: model.saved)
        }
    }
}
