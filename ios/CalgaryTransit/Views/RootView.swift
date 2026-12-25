import SwiftUI

/// Full-screen Apple Maps with a persistent bottom sheet, like the Maps app
/// itself. On its side, the phone is too short for a sheet, so it goes beside the map.
struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.verticalSizeClass) private var height
    @State private var sheetShown = true

    var body: some View {
        let sideways = height == .compact
        HStack(spacing: 0) {
            if sideways {
                SheetContainer().frame(maxWidth: 380)
                Divider().ignoresSafeArea()
            }
            GeometryReader { space in
                ZStack(alignment: .topTrailing) {
                    TransitMapView(covered: sideways ? 0 : model.sheetDetent == model.collapsed ? 120 : space.size.height * 0.48)
                        .ignoresSafeArea()
                    MapButtons()
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
            }
        }
        .tint(Color.link)
        .onChange(of: sideways, initial: true) { sheetShown = !sideways }
        .task { await model.start() }
        .task { await model.pollVehicles() }
        .task { await model.glideVehicles() }
        .task { await model.pollAlerts() }
        .sheet(isPresented: $sheetShown) {
            SheetContainer()
                .presentationDetents([model.collapsed, .medium, .large], selection: Bindable(model).sheetDetent)
                .presentationBackgroundInteraction(.enabled(upThrough: .medium))
                .presentationCornerRadius(24)
                // Solid: text over a blurred map is hard to read.
                .presentationBackground(Color(.systemGroupedBackground))
                .interactiveDismissDisabled()
        }
    }
}
