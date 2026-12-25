import SwiftUI
import MapKit

struct HomeSheet: View {
    @Environment(AppModel.self) private var model
    @State private var search = PlaceSearch()
    @FocusState private var searchFocused: Bool

    var body: some View {
        @Bindable var model = model

        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(.quiet).accessibilityHidden(true)
                TextField("Where to?", text: $search.query, prompt: Text("Where to?").foregroundStyle(.quiet))
                    .focused($searchFocused)
                    .submitLabel(.search)
                    .autocorrectionDisabled()
                if !search.query.isEmpty {
                    Button { search.query = "" } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.quiet)
                            .frame(minWidth: 44, minHeight: 44)
                    }
                    .accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, 10)
            .frame(minHeight: 44)
            .background(.quaternary, in: RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal)
            .padding(.top, 16)
            .padding(.bottom, 8)

            if search.query.isEmpty {
                NearbyList()
            } else {
                SearchResultsList(search: search) { item in
                    search.query = ""
                    searchFocused = false
                    model.show(place: PlaceRef(item))
                }
            }
        }
        .onChange(of: searchFocused) { _, focused in
            if focused { model.sheetDetent = .large }
        }
        .toolbar(.hidden, for: .navigationBar)
    }
}

struct SearchResultsList: View {
    let search: PlaceSearch
    let onPick: (MKMapItem) -> Void

    var body: some View {
        List(search.results, id: \.self) { completion in
            Button {
                Task {
                    if let item = await search.resolve(completion) { onPick(item) }
                }
            } label: {
                HStack(spacing: 12) {
                    Image(systemName: "mappin.circle.fill")
                        .font(.title2)
                        .foregroundStyle(.red)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading) {
                        Text(completion.title).foregroundStyle(.primary)
                        if !completion.subtitle.isEmpty {
                            Text(completion.subtitle).font(.caption).foregroundStyle(.quiet)
                        }
                    }
                }
            }
        }
        .listStyle(.plain)
    }
}

struct NearbyList: View {
    @Environment(AppModel.self) private var model
    @Environment(\.switchCity) private var switchCity

    // Held here because a sheet on a Section is put on each of its rows, and
    // they then dismiss one another.
    @State private var editingCommute = false
    @State private var setting: SavedStore.Spot?

    /// What the map can't show, or isn't sure of.
    private var mapNote: String? {
        var notes: [String] = []
        if model.showBuses {
            notes.append(model.live.buses
                ? String(localized: "\(model.buses.count) buses live across the city.")
                : String(localized: "Live buses aren't available in \(model.city.name) yet."))
        }
        if !model.ctrains.isEmpty, !model.ctrains.contains(where: \.realtime) {
            notes.append(String(localized: "Trains are shown where the timetable puts them."))
        }
        return notes.isEmpty ? nil : notes.joined(separator: " ")
    }

    var body: some View {
        @Bindable var model = model

        List {
            if let here = model.cityHere {
                Section {
                    Button { switchCity(here) } label: {
                        Label("You're in \(here.name). Switch to it", systemImage: "location.fill")
                    }
                }
            }

            CommuteSection(editing: $editingCommute)

            SavedSections(setting: $setting)

            Section {
                if model.cities.count > 1 {
                    Picker(selection: Binding(get: { model.city }, set: { switchCity($0) })) {
                        ForEach(model.cities) { Text($0.name).tag($0) }
                    } label: {
                        Label("City", systemImage: "building.2.fill")
                    }
                    .tint(Color.quiet)
                }
                Toggle(isOn: $model.showBuses) {
                    Label("Show buses on map", systemImage: "bus.fill")
                }
                .onChange(of: model.showBuses) { _, on in
                    if on { Task { await model.loadBuses() } }
                }
                Button { model.path = [.network]; model.sheetDetent = .large } label: {
                    Label("Stations and vehicles as a list", systemImage: "list.bullet")
                }
            } footer: {
                if let mapNote { Text(mapNote).foregroundStyle(.quiet) }
            }

            Section {
                if model.nearbyLoading {
                    ProgressView().frame(maxWidth: .infinity)
                } else if let error = model.nearbyError, model.nearby.isEmpty {
                    Label(error, systemImage: "exclamationmark.triangle").foregroundStyle(.quiet)
                } else if model.nearby.isEmpty {
                    Text("No stops found nearby.").foregroundStyle(.quiet)
                }

                ForEach(model.nearby) { entry in
                    Button {
                        model.open(StopRef(
                            kind: .stop(id: entry.stop.stopId),
                            title: entry.stop.stopName,
                            latitude: entry.stop.coordinates?.latitude ?? model.city.coordinate.latitude,
                            longitude: entry.stop.coordinates?.longitude ?? model.city.coordinate.longitude
                        ))
                    } label: {
                        NearbyStopCard(entry: entry)
                    }
                    .buttonStyle(.plain)
                }
            } header: {
                SectionTitle("Nearby departures")
            }
        }
        .listStyle(.insetGrouped)
        .sheet(isPresented: $editingCommute) {
            NavigationStack { CommuteSetup() }
        }
        .sheet(item: $setting) { spot in
            NavigationStack {
                PlacePicker(title: spot.name, allowCurrentLocation: false) { place in
                    model.saved[spot] = place
                    setting = nil
                }
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { setting = nil } }
                }
            }
        }
        .task(id: model.saved.commute) {
            while !Task.isCancelled {
                await model.commute.refresh()
                try? await Task.sleep(for: .seconds(30))
            }
        }
        .refreshable { await model.refreshNearby(force: true) }
        .task(id: model.location.location?.coordinate.latitude) {
            await model.refreshNearby()
        }
        .task {
            // Keep the countdowns fresh while the list is visible.
            while !Task.isCancelled {
                try? await Task.sleep(for: .seconds(30))
                await model.refreshNearby(force: true)
            }
        }
    }
}

struct NearbyStopCard: View {
    let entry: NearbyStop

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Reflow {
                Text(entry.stop.stopName).font(.headline).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                if let d = entry.stop.distanceMeters {
                    Text("\(Int(d)) m").font(.caption).foregroundStyle(.quiet)
                }
            }
            if entry.arrivals.isEmpty {
                Text("No upcoming departures").font(.subheadline).foregroundStyle(.quiet)
            } else {
                ForEach(entry.arrivals.prefix(3)) { ArrivalRow(arrival: $0) }
            }
        }
        .padding(.vertical, 4)
    }
}
