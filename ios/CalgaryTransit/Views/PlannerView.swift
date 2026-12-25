import SwiftUI
import MapKit

struct PlannerView: View {
    @Environment(AppModel.self) private var model
    @State private var picking: Field?

    enum Field: Identifiable { case from, to; var id: Self { self } }

    var body: some View {
        @Bindable var model = model

        List {
            Section {
                row("From", model.origin?.name ?? "My Location", icon: "location.fill", tint: .blue) { picking = .from }
                row("To", model.destination?.name ?? "Choose destination", icon: "mappin.circle.fill", tint: .red) { picking = .to }
            }

            Section {
                Picker("Mode", selection: $model.mode) {
                    ForEach(TravelMode.allCases) { Label($0.rawValue, systemImage: $0.icon).tag($0) }
                }
                .pickerStyle(.segmented)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }

            if model.mode == .transit {
                Section { Toggle("Step-free only", isOn: Bindable(model.saved).stepFree) }
            }

            if model.mode == .transit { timing }

            results
        }
        .navigationTitle("Directions")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let to = model.destination, let url = WebLink.trip(from: model.origin, to: to, mode: model.mode) {
                ToolbarItem(placement: .topBarTrailing) { ShareLink(item: url) }
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button("Close") { model.goHome() }
            }
        }
        .onChange(of: model.mode) { _, _ in Task { await model.plan() } }
        .onChange(of: model.when) { _, _ in Task { await model.plan() } }
        .onChange(of: model.saved.stepFree) { _, _ in Task { await model.plan() } }
        .sheet(item: $picking) { field in
            NavigationStack {
                PlacePicker(title: field == .from ? "Start" : "Destination", allowCurrentLocation: field == .from) { place in
                    picking = nil
                    if field == .from { model.origin = place } else { model.destination = place; model.pin = place }
                    Task { await model.plan() }
                }
            }
            .presentationDetents([.large])
        }
    }

    private func row(_ label: String, _ value: String, icon: String, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Reflow {
                Image(systemName: icon).foregroundStyle(tint).frame(minWidth: 24).accessibilityHidden(true)
                Text(label).foregroundStyle(.quiet)
                Spacer(minLength: 0)
                Text(value).foregroundStyle(Color.primary)
            }
        }
        .accessibilityLabel("\(label), \(value)")
        .accessibilityHint("Changes it")
    }

    private var timing: some View {
        Section {
            Picker("When", selection: Binding(
                get: { model.when.kind },
                set: { model.when = TripTime($0, model.when.date ?? suggested($0)) }
            )) {
                ForEach(TripTime.Kind.allCases) { Text($0.rawValue).tag($0) }
            }
            .tint(Color.quiet)
            if let date = model.when.date {
                DatePicker(model.when.kind.rawValue, selection: Binding(
                    get: { date },
                    set: { model.when = TripTime(model.when.kind, $0) }
                ), in: min(date, Date())...)
                .environment(\.timeZone, model.city.timeZone)
            }
        }
    }

    /// On the next five minutes; an hour on when it's a time to be there.
    private func suggested(_ kind: TripTime.Kind) -> Date {
        let from = Date().timeIntervalSince1970 + (kind == .arrive ? 3600 : 0)
        return Date(timeIntervalSince1970: (from / 300).rounded(.up) * 300)
    }

    @ViewBuilder private var results: some View {
        if model.planning {
            Section { ProgressView("Finding routes…").frame(maxWidth: .infinity) }
        } else if let error = model.planError {
            Section { Label(error.isEmpty ? "No route found." : error, systemImage: "exclamationmark.triangle").foregroundStyle(.quiet) }
        } else if let route = model.appleRoute {
            Section {
                Reflow {
                    Image(systemName: model.mode.icon).accessibilityLabel(model.mode.rawValue)
                    Text(Duration.seconds(route.expectedTravelTime).formatted(.units(allowed: [.hours, .minutes], width: .abbreviated)))
                        .font(.title3.bold())
                    Spacer()
                    Text(Measurement(value: route.distance, unit: UnitLength.meters)
                        .formatted(.measurement(width: .abbreviated, usage: .road)))
                        .foregroundStyle(.quiet)
                }
            }
        } else if !model.tripRoutes.isEmpty {
            Section {
                ForEach(Array(model.tripRoutes.enumerated()), id: \.element.id) { index, route in
                    let selected = index == model.selectedTripIndex
                    Button { model.select(tripAt: index) } label: {
                        TripRouteCard(route: route, selected: selected).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(route.spoken)
                    .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
                }
            } header: {
                SectionTitle("Routes")
            }
            if let trip = model.selectedTrip {
                Section {
                    Button { model.startTrip() } label: {
                        Label("Start trip", systemImage: "location.north.line.fill")
                            .font(.headline)
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 6)
                    }
                    .mainButton()
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets())
                } footer: {
                    Text("Tells you when to leave, board and get off, even with the phone in your pocket.").foregroundStyle(.quiet)
                }
                Section {
                    ForEach(trip.segments) { SegmentRow(segment: $0) }
                } header: {
                    SectionTitle("Steps")
                }
            }
        }
    }
}

struct TripRouteCard: View {
    let route: TripRoute
    let selected: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Reflow {
                Text("\(route.minutes) min").font(.title3.bold())
                // Not told by the outline alone.
                if selected { Image(systemName: "checkmark.circle.fill").foregroundStyle(.tint) }
                Spacer(minLength: 0)
                if let a = route.summary.departAt, let b = route.summary.arriveAt {
                    Text("\(a.cityTime) – \(b.cityTime)")
                        .font(.subheadline).foregroundStyle(.quiet)
                }
            }
            Wrap(spacing: 6) {
                ForEach(route.segments) { seg in
                    if seg.isWalk {
                        Image(systemName: "figure.walk").foregroundStyle(.quiet)
                    } else {
                        LineBadge(text: seg.badgeText, color: seg.tint)
                    }
                    if seg.id != route.segments.last?.id {
                        Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary)
                    }
                }
            }
            Reflow {
                if let walk = route.summary.totalWalkingDistanceText { Label(walk, systemImage: "figure.walk") }
                if let n = route.summary.numTransfers, n > 0 { Text("\(n) transfer\(n == 1 ? "" : "s")") }
                if let fare = route.summary.fare, !fare.isEmpty { Text(fare) }
            }
            .font(.caption).foregroundStyle(.quiet)
        }
        .padding(.vertical, 4)
        .padding(.horizontal, 8)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(selected ? Color.link : .clear, lineWidth: 2))
    }
}

extension TripRoute {
    /// "26 min, 8:12 to 8:38. Walk, Red Line train, walk. 1 transfer"
    var spoken: String {
        var text = "\(minutes) minutes"
        if let a = summary.departAt, let b = summary.arriveAt { text += ", \(a.cityTime) to \(b.cityTime)" }
        text += ". " + segments.map { $0.isWalk ? "Walk \($0.minutes) minutes" : Guidance.vehicleName($0) }.joined(separator: ", then ")
        if let n = summary.numTransfers, n > 0 { text += ". \(n) transfer\(n == 1 ? "" : "s")" }
        if let fare = summary.fare, !fare.isEmpty { text += ". \(fare)" }
        return text
    }
}

struct SegmentRow: View {
    enum State { case done, now }

    let segment: TripSegment
    /// During a trip, where this step stands.
    var state: State?

    private var detailText: String {
        var parts = state == .done ? ["Done"] : state == .now ? ["Now"] : []
        parts.append("\(segment.minutes) min")
        if segment.isWalk, let d = segment.distance { parts.append("\(Int(d)) m") }
        if !segment.isWalk, let n = segment.numStops { parts.append("\(n) stop\(n == 1 ? "" : "s")") }
        if !segment.isWalk, let stepFree = segment.stepFree {
            parts.append(stepFree ? "Step-free" : "Not step-free")
        }
        return parts.joined(separator: " · ")
    }

    var body: some View {
        Reflow(alignment: .top) {
            if state == .done {
                Image(systemName: "checkmark").frame(minWidth: 40).padding(.top, 4).accessibilityHidden(true)
            } else if segment.isWalk {
                Image(systemName: "figure.walk").frame(minWidth: 40).padding(.top, 4).accessibilityHidden(true)
            } else {
                LineBadge(text: segment.badgeText, color: segment.tint)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(segment.instruction ?? (segment.isWalk ? "Walk" : "Ride"))
                Text(detailText).font(.caption).foregroundStyle(.quiet)
            }
        }
        .foregroundStyle(state == .done ? Color.quiet : .primary)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(state == .now ? .isSelected : [])
    }
}

/// Apple Maps search used to pick the start or destination.
struct PlacePicker: View {
    @Environment(AppModel.self) private var model
    let title: String
    let allowCurrentLocation: Bool
    let onPick: (PlaceRef?) -> Void

    @State private var search = PlaceSearch()

    var body: some View {
        VStack(spacing: 0) {
            if allowCurrentLocation {
                Button { onPick(nil) } label: {
                    Label("My Location", systemImage: "location.fill").padding()
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                Divider()
            }
            SearchResultsList(search: search) { item in onPick(PlaceRef(item)) }
        }
        .searchable(text: $search.query, placement: .navigationBarDrawer(displayMode: .always),
                    prompt: Text("Search \(City.current.name)").foregroundStyle(.quiet))
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
