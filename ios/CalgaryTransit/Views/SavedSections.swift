import SwiftUI

/// Home, work, saved stops, the trip under way and alerts on watched routes.
struct SavedSections: View {
    @Environment(AppModel.self) private var model
    @Binding var setting: SavedStore.Spot?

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
            Section {
                ForEach(disruptions) { alert in
                    DisclosureGroup {
                        Text(alert.description ?? String(localized: "No details given.")).font(.subheadline)
                    } label: {
                        Label("\(alert.routes.filter(model.saved.isWatching).joined(separator: ", ")): \(alert.title)",
                              systemImage: "exclamationmark.triangle.fill")
                    }
                }
            } header: {
                SectionTitle("Disruptions on your routes")
            }
        }

        Section {
            ForEach(SavedStore.Spot.allCases) { spot in
                let place = model.saved[spot]
                HStack {
                    Button {
                        if let place { model.startDirections(to: place) } else { setting = spot }
                    } label: {
                        HStack(spacing: 12) {
                            Image(systemName: spot.icon).foregroundStyle(.tint).frame(minWidth: 24).accessibilityHidden(true)
                            VStack(alignment: .leading) {
                                Text(place != nil ? spot.name : spot == .home ? String(localized: "Set home") : String(localized: "Set work"))
                                    .foregroundStyle(Color.primary)
                                if let place { Text(place.name).font(.caption).foregroundStyle(.quiet) }
                            }
                            Spacer(minLength: 0)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(place == nil ? "" : "Shows how to get there")
                    // Swiping isn't for everyone.
                    if place != nil {
                        Menu {
                            Button("Change") { setting = spot }
                            Button("Remove", role: .destructive) { model.saved[spot] = nil }
                        } label: {
                            Image(systemName: "ellipsis").frame(minWidth: 44, minHeight: 44)
                        }
                        .accessibilityLabel(spot == .home ? "Options for home" : "Options for work")
                    }
                }
                .swipeActions {
                    if place != nil {
                        Button("Remove", role: .destructive) { model.saved[spot] = nil }.tint(Color.solidDanger)
                        Button("Change") { setting = spot }.tint(Color.busGrey)
                    }
                }
            }
            ForEach(model.saved.stops) { stop in
                Button { model.open(stop) } label: {
                    Label {
                        Text(stop.title).foregroundStyle(Color.primary)
                    } icon: {
                        Image(systemName: "star.fill").foregroundStyle(.caution)
                    }
                }
                .swipeActions {
                    Button("Remove", role: .destructive) { model.saved.toggle(stop) }.tint(Color.solidDanger)
                }
            }
        } header: {
            SectionTitle("Saved")
        }
    }
}
