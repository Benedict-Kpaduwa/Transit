import SwiftUI

struct PlaceDetailView: View {
    @Environment(AppModel.self) private var model
    let place: PlaceRef

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(place.name).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                    if !place.subtitle.isEmpty {
                        Text(place.subtitle).foregroundStyle(.quiet)
                    }
                }

                Button {
                    model.startDirections(to: place)
                } label: {
                    Label("Directions", systemImage: "arrow.triangle.turn.up.right.diamond.fill")
                        .font(.headline)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .mainButton()

                Reflow {
                    ForEach(SavedStore.Spot.allCases) { spot in
                        let isThis = model.saved[spot] == place
                        Button { model.saved[spot] = isThis ? nil : place } label: {
                            Label(spot == .home ? (isThis ? "Saved as home" : "Set as home") : (isThis ? "Saved as work" : "Set as work"),
                                  systemImage: spot.icon)
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.bordered)
                    }
                }

            }
            .padding()
        }
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let url = WebLink.trip(from: nil, to: place, mode: .transit) {
                ToolbarItem(placement: .topBarTrailing) { ShareLink(item: url) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Close") { model.goHome() }
            }
        }
    }
}
