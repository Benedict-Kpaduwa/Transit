import SwiftUI

extension Vehicle {
    /// "Red Line train to Tuscany, next stop Sunnyside"
    var spoken: String {
        (headsign.map { String(localized: "vehicle to", defaultValue: "\(name) to \($0)") } ?? name)
            + (nextStop.map { ", " + String(localized: "next stop \($0)") } ?? "")
    }
}

/// A train or bus tapped on the map: where it's going and when it gets there.
struct VehicleDetailView: View {
    @Environment(AppModel.self) private var model
    let id: String

    @State private var known: Vehicle?
    @State private var trip: LiveTrip?

    private var ahead: [LiveTrip.Stop] { (trip?.stops ?? []).filter { !$0.passed && !$0.skipped } }

    private func status(_ vehicle: Vehicle) -> (text: String, color: Color) {
        guard vehicle.isTrain ? vehicle.realtime : trip?.realtime == true else {
            return (String(localized: "Timetable only, no live prediction"), .quiet)
        }
        let late: Double
        if vehicle.isTrain {
            late = vehicle.delay
        } else {
            guard let next = ahead.first else { return (String(localized: "Live"), .good) }
            late = next.time.timeIntervalSince(next.scheduled)
        }
        let minutes = Int((late / 60).rounded())
        if minutes >= 2 { return (String(localized: "\(minutes) min late"), .caution) }
        if minutes <= -2 { return (String(localized: "\(-minutes) min early"), .caution) }
        return (String(localized: "On time"), .good)
    }

    var body: some View {
        List {
            if let vehicle = model.vehicle(id) ?? known {
                Section {
                    Reflow {
                        LineBadge(text: vehicle.badgeText, color: vehicle.tint)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(vehicle.headsign.map { String(localized: "To \($0)") } ?? vehicle.name).font(.headline)
                            let status = status(vehicle)
                            Text(status.text).font(.subheadline).foregroundStyle(status.color)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    if model.vehicle(id) == nil {
                        Text("This one has finished its trip or stopped reporting.").foregroundStyle(.quiet)
                    } else {
                        Button { model.center(on: vehicle) } label: {
                            Label("Show on the map", systemImage: "scope")
                        }
                    }
                }
            }
            Section {
                if trip == nil { ProgressView().frame(maxWidth: .infinity) }
                if trip != nil, ahead.isEmpty { Text("No more stops.").foregroundStyle(.quiet) }
                ForEach(Array(ahead.enumerated()), id: \.offset) { _, stop in
                    Reflow {
                        Text(stop.name ?? String(localized: "Stop"))
                        Spacer(minLength: 0)
                        Text(stop.time.cityTime).monospacedDigit().fontWeight(.semibold)
                    }
                    .accessibilityElement(children: .combine)
                }
            } header: {
                SectionTitle("Next stops")
            }
        }
        .navigationTitle((model.vehicle(id) ?? known)?.name ?? String(localized: "Vehicle"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Close") { model.goHome() } }
        }
        .task(id: id) {
            while !Task.isCancelled {
                known = model.vehicle(id) ?? known
                if let trip = known?.tripId, let found = try? await model.api.liveTrip(trip, near: Date()) { self.trip = found }
                try? await Task.sleep(for: .seconds(15))
            }
        }
    }
}

/// Everything that can be tapped on the map, for riders who'd rather not use a map.
struct NetworkListView: View {
    @Environment(AppModel.self) private var model
    @State private var text = ""

    private func matches(_ names: String?...) -> Bool {
        text.isEmpty || names.contains { $0?.localizedStandardContains(text) == true }
    }

    var body: some View {
        let stations = model.stations.filter { matches($0.name, $0.lines.map(\.label).joined(separator: " ")) }
        let vehicles = (model.ctrains + (model.showBuses ? model.buses : [])).filter { matches($0.name, $0.headsign, $0.nextStop) }
        List {
            Section {
                if stations.isEmpty { Text("None found.").foregroundStyle(.quiet) }
                ForEach(stations) { station in
                    Button { model.open(station) } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(station.name).foregroundStyle(Color.primary)
                            Text(station.lines.map(\.label).joined(separator: ", ")).font(.caption).foregroundStyle(.quiet)
                        }
                    }
                }
            } header: {
                SectionTitle("Stations")
            }
            Section {
                if vehicles.isEmpty { Text("None found.").foregroundStyle(.quiet) }
                ForEach(vehicles) { vehicle in
                    Button { model.open(vehicle) } label: {
                        Reflow {
                            LineBadge(text: vehicle.badgeText, color: vehicle.tint)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(vehicle.headsign.map { String(localized: "To \($0)") } ?? vehicle.name).foregroundStyle(Color.primary)
                                if let next = vehicle.nextStop {
                                    Text("Next: \(next)").font(.caption).foregroundStyle(.quiet)
                                }
                            }
                        }
                    }
                    .accessibilityLabel(vehicle.spoken)
                }
            } header: {
                SectionTitle(model.showBuses ? "Trains and buses running now" : "Trains running now")
            }
        }
        .searchable(text: $text, placement: .navigationBarDrawer(displayMode: .always),
                    prompt: Text("Station, route or destination").foregroundStyle(.quiet))
        .navigationTitle("Stations and vehicles")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) { Button("Close") { model.goHome() } }
        }
    }
}
