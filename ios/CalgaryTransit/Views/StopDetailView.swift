import SwiftUI
import MapKit

struct StopDetailView: View {
    @Environment(AppModel.self) private var model
    let ref: StopRef

    @State private var arrivals: [Arrival] = []
    @State private var loading = true
    @State private var failed = false

    /// The routes seen leaving here, for turning alerts on.
    private var routes: [WatchedRoute] {
        var seen = Set<String>()
        return arrivals.compactMap { a in
            guard let route = a.routeShortName, seen.insert(route).inserted else { return nil }
            return WatchedRoute(route: route, name: a.isCTrain ? trainName(a) : String(localized: "Route \(route)"))
        }
        .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
    }

    private func trainName(_ a: Arrival) -> String {
        model.city.lines(named: a.line).first?.label ?? a.badgeText
    }

    var body: some View {
        List {
            Section {
                // In full: there isn't room for most names in the bar.
                Text(ref.title).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                Button {
                    let coordinate = ref.coordinate
                    model.startDirections(to: PlaceRef(name: ref.title, subtitle: String(localized: "Transit stop"), coordinate: coordinate))
                } label: {
                    Label("Directions to here", systemImage: "arrow.triangle.turn.up.right.diamond.fill")
                }
            }

            Section {
                if loading {
                    ProgressView().frame(maxWidth: .infinity)
                } else if failed {
                    Label("Couldn't load departures.", systemImage: "exclamationmark.triangle")
                        .foregroundStyle(.quiet)
                } else if arrivals.isEmpty {
                    Text("No upcoming departures.").foregroundStyle(.quiet)
                }
                ForEach(arrivals) { ArrivalRow(arrival: $0) }
            } header: {
                SectionTitle("Departures")
            }

            if !routes.isEmpty {
                Section {
                    ForEach(routes) { route in
                        Toggle(route.name, isOn: Binding(
                            get: { model.saved.isWatching(route.route) },
                            set: { on in
                                model.saved.toggle(route)
                                if on { Task { await Notifier.askPermission() } }
                            }
                        ))
                    }
                } header: {
                    SectionTitle("Disruption alerts")
                } footer: {
                    Text("iOS decides how often the app may check in the background, so an alert can arrive late.")
                        .foregroundStyle(.quiet)
                }
            }
        }
        .navigationTitle("Stop")
        .navigationBarTitleDisplayMode(.inline)
        .task(id: ref.id) {
            while !Task.isCancelled {
                do {
                    arrivals = try await model.api.arrivals(for: ref)
                    failed = false
                } catch {
                    failed = arrivals.isEmpty
                }
                loading = false
                try? await Task.sleep(for: .seconds(20))
            }
        }
        .toolbar {
            ToolbarItemGroup(placement: .topBarTrailing) {
                Button { model.saved.toggle(ref) } label: {
                    Image(systemName: model.saved.isSaved(ref) ? "star.fill" : "star")
                }
                .accessibilityLabel(model.saved.isSaved(ref) ? "Remove from saved stops" : "Save this stop")
                if let url = WebLink.stop(ref) { ShareLink(item: url) }
                Button("Close") { model.goHome() }
            }
        }
    }
}
