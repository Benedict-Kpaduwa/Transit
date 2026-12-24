import SwiftUI

/// Home, work, saved stops, the trip under way and alerts on watched routes.
struct SavedSections: View {
    @Environment(AppModel.self) private var model
    @State private var setting: SavedStore.Spot?

    var body: some View {
        if let advice = model.guide.advice {
            Section {
                Button { model.openGuide() } label: {
                    AdviceCard(advice: advice)
                }
                .buttonStyle(.plain)
                .listRowInsets(EdgeInsets())
            }
        }

        let disruptions = model.saved.relevant(model.alerts)
        if !disruptions.isEmpty {
            Section("Disruptions on your routes") {
                ForEach(disruptions) { alert in
                    DisclosureGroup {
                        Text(alert.description ?? "No details given.").font(.subheadline)
                    } label: {
                        Label("\(alert.routes.filter(model.saved.isWatching).joined(separator: ", ")): \(alert.title)",
                              systemImage: "exclamationmark.triangle.fill")
                    }
                }
            }
        }

        Section("Saved") {
            ForEach(SavedStore.Spot.allCases) { spot in
                let place = model.saved[spot]
                Button {
                    if let place { model.startDirections(to: place) } else { setting = spot }
                } label: {
                    HStack(spacing: 12) {
                        Image(systemName: spot.icon).foregroundStyle(.tint).frame(width: 24)
                        VStack(alignment: .leading) {
                            Text(place == nil ? "Set \(spot.rawValue.lowercased())" : spot.rawValue)
                                .foregroundStyle(.primary)
                            if let place { Text(place.name).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
                .swipeActions {
                    if place != nil {
                        Button("Remove", role: .destructive) { model.saved[spot] = nil }
                        Button("Change") { setting = spot }
                    }
                }
            }
            ForEach(model.saved.stops) { stop in
                Button { model.open(stop) } label: {
                    Label {
                        Text(stop.title).foregroundStyle(.primary)
                    } icon: {
                        Image(systemName: "star.fill").foregroundStyle(.yellow)
                    }
                }
                .swipeActions {
                    Button("Remove", role: .destructive) { model.saved.toggle(stop) }
                }
            }
        }
        .sheet(item: $setting) { spot in
            NavigationStack {
                PlacePicker(title: spot.rawValue, allowCurrentLocation: false) { place in
                    model.saved[spot] = place
                    setting = nil
                }
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { setting = nil } }
                }
            }
        }
    }
}
