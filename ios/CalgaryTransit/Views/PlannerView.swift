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
                row(String(localized: "From"), model.origin?.name ?? String(localized: "My Location"), icon: "location.fill", tint: .blue) { picking = .from }
                row(String(localized: "To"), model.destination?.name ?? String(localized: "Choose destination"), icon: "mappin.circle.fill", tint: .red) { picking = .to }
            }

            Section {
                // Buttons rather than a segmented control: five don't fit in one.
                Wrap(spacing: 8) {
                    ForEach(TravelMode.allCases) { mode in ModeButton(mode: mode, selected: $model.mode) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .listRowBackground(Color.clear)
                .listRowInsets(EdgeInsets())
            }

            if model.mode.hasTrips {
                Section { Toggle("Step-free only", isOn: Bindable(model.saved).stepFree) }
                timing
            }

            if model.mode.hasTrips, !model.avoided.isEmpty {
                Section {
                    ForEach(model.avoided) { route in
                        Button { model.allow(route) } label: {
                            Reflow {
                                Label("Without \(route.name)", systemImage: "nosign").foregroundStyle(Color.primary)
                                Spacer(minLength: 0)
                                Text("Allow again")
                            }
                        }
                    }
                }
            }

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
                PlacePicker(title: field == .from ? String(localized: "Start") : String(localized: "Destination"), allowCurrentLocation: field == .from) { place in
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
                ForEach(TripTime.Kind.allCases) { Text($0.name).tag($0) }
            }
            .tint(Color.quiet)
            if let date = model.when.date {
                DatePicker(model.when.kind.name, selection: Binding(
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
            Section { Label(error.isEmpty ? String(localized: "No route found.") : error, systemImage: "exclamationmark.triangle").foregroundStyle(.quiet) }
        } else if let route = model.appleRoute {
            Section {
                Reflow {
                    Image(systemName: model.mode.icon).accessibilityLabel(model.mode.name)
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
                    ForEach(trip.segments) { segment in
                        SegmentRow(segment: segment) { model.avoid(segment) }
                    }
                } header: {
                    SectionTitle("Steps")
                }
            }
        }
    }
}

private struct ModeButton: View {
    let mode: TravelMode
    @Binding var selected: TravelMode

    var body: some View {
        let on = mode == selected
        Button { selected = mode } label: {
            // Not a Label: in a list it keeps a column for the icon and squeezes the words out.
            HStack(spacing: 6) {
                Image(systemName: mode.icon).accessibilityHidden(true)
                Text(mode.name)
            }
                .font(.subheadline.weight(on ? .bold : .regular))
                .foregroundStyle(on ? Color.white : .primary)
                .padding(.horizontal, 12)
                .frame(minHeight: 44)
                .background(on ? Color.solid : Color(.secondarySystemGroupedBackground), in: Capsule())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// What is unusual about a trip, in the colour of how bad it is.
private struct Warnings: View {
    let route: TripRoute

    var body: some View {
        ForEach(route.warnings, id: \.self) { warning in
            Label(warning.text, systemImage: warning.good ? "checkmark.circle.fill"
                  : warning.severe ? "exclamationmark.triangle.fill" : "clock.fill")
                .font(.caption)
                .foregroundStyle(warning.good ? Color.good : warning.severe ? .danger : .caution)
                .fixedSize(horizontal: false, vertical: true)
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
                    if !seg.isRide {
                        Image(systemName: seg.icon).foregroundStyle(.quiet)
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
                if let n = route.summary.numTransfers, n > 0 { Text(n == 1 ? "1 transfer" : "\(n) transfers") }
                if let fare = route.summary.fare, !fare.isEmpty { Text(fare) }
            }
            .font(.caption).foregroundStyle(.quiet)
            Warnings(route: route)
        }
        .padding(.vertical, 4)
        .padding(.horizontal, 8)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(selected ? Color.link : .clear, lineWidth: 2))
    }
}

extension TripRoute {
    /// "26 min, 8:12 to 8:38. Walk, Red Line train, walk. 1 transfer"
    var spoken: String {
        var parts = [String(localized: "\(minutes) minutes")]
        if let a = summary.departAt, let b = summary.arriveAt {
            parts[0] += ", " + String(localized: "\(a.cityTime) to \(b.cityTime)")
        }
        parts.append(segments.map { segment in
            let n = segment.minutes
            return switch segment.type {
            case "walk": String(localized: "Walk \(n) minutes")
            case "drive": String(localized: "Drive \(n) minutes")
            case "bike": String(localized: "Cycle \(n) minutes")
            default: Guidance.vehicleName(segment)
            }
        }.joined(separator: String(localized: ", then ")))
        if let n = summary.numTransfers, n > 0 {
            parts.append(n == 1 ? String(localized: "1 transfer") : String(localized: "\(n) transfers"))
        }
        if let fare = summary.fare, !fare.isEmpty { parts.append(fare) }
        return (parts + warnings.map(\.text)).joined(separator: ". ")
    }
}

struct SegmentRow: View {
    enum State { case done, now }

    let segment: TripSegment
    /// During a trip, where this step stands.
    var state: State?
    /// Looks for a way without this ride. Offered when there is an alert about it.
    var onAvoid: (() -> Void)?

    init(segment: TripSegment, state: State? = nil, onAvoid: (() -> Void)? = nil) {
        self.segment = segment
        self.state = state
        self.onAvoid = onAvoid
    }

    private var detailText: String {
        var parts = state == .done ? [String(localized: "Done")] : state == .now ? [String(localized: "Now")] : []
        parts.append(Arrival.format(minutes: segment.minutes))
        if !segment.isRide, let d = segment.distance {
            parts.append(d < 1000 ? "\(Int(d)) m" : (d / 1000).formatted(.number.precision(.fractionLength(1))) + " km")
        }
        if segment.isRide, let n = segment.numStops {
            parts.append(n == 1 ? String(localized: "1 stop") : String(localized: "\(n) stops"))
        }
        if segment.isRide, let stepFree = segment.stepFree {
            parts.append(stepFree ? String(localized: "Step-free") : String(localized: "Not step-free"))
        }
        return parts.joined(separator: " · ")
    }

    /// Alerts to open, so it can't be read out as one thing.
    private var hasControls: Bool { state == nil && !segment.alerts.isEmpty }

    var body: some View {
        if hasControls {
            row
        } else {
            row.accessibilityElement(children: .combine).accessibilityAddTraits(state == .now ? .isSelected : [])
        }
    }

    private var row: some View {
        Reflow(alignment: .top) {
            if state == .done {
                Image(systemName: "checkmark").frame(minWidth: 40).padding(.top, 4).accessibilityHidden(true)
            } else if !segment.isRide {
                Image(systemName: segment.icon).frame(minWidth: 40).padding(.top, 4).accessibilityHidden(true)
            } else {
                // The instruction names the route as well.
                LineBadge(text: segment.badgeText, color: segment.tint).accessibilityHidden(hasControls)
            }
            VStack(alignment: .leading, spacing: 2) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(segment.instruction ?? segment.kind)
                    Text(detailText).font(.caption).foregroundStyle(.quiet)
                    if state != .done {
                        ForEach(notes, id: \.self) { Text($0).font(.caption).foregroundStyle(.quiet) }
                        if let connection = segment.connection { ConnectionNote(connection: connection) }
                    }
                }
                .accessibilityElement(children: .combine)
                if hasControls {
                    ForEach(segment.alerts) { alert in
                        DisclosureGroup {
                            Text(alert.description ?? String(localized: "No details given.")).font(.subheadline)
                        } label: {
                            Label(alert.title, systemImage: "exclamationmark.triangle.fill")
                                .font(.subheadline).foregroundStyle(.caution)
                        }
                    }
                    if let onAvoid, segment.routeId != nil {
                        Button("Find a way without \(segment.routeName)", action: onAvoid)
                            .buttonStyle(.bordered)
                    }
                }
            }
        }
        .foregroundStyle(state == .done ? Color.quiet : .primary)
    }

    /// About leaving the car or the bike.
    private var notes: [String] {
        guard let parking = segment.parkingSeconds, parking > 0 else { return [] }
        let time = Arrival.format(minutes: max(1, Int((parking / 60).rounded())))
        guard segment.type == "drive" else { return [String(localized: "Then \(time) to lock your bike")] }
        var found = [String(localized: "Then \(time) to park")]
        switch segment.parkingFee {
        case "yes": found.append(String(localized: "Parking costs money here."))
        case "some": found.append(String(localized: "Some of the parking here is free."))
        case "no": found.append(String(localized: "Parking is free here."))
        default: break
        }
        return found + [String(localized: "Lots can fill up early on weekdays")]
    }
}

/// How likely the change to a ride is to work, and what happens if it doesn't.
private struct ConnectionNote: View {
    let connection: TripSegment.Connection

    private var text: String? {
        if let percent = connection.percent {
            return String(localized: "This change works about \(percent)% of the time, with \(connection.spare) to spare")
        }
        return connection.level == nil ? nil : String(localized: "Tight change: \(connection.spare) to spare")
    }

    var body: some View {
        if let text {
            Text(text).font(.caption).foregroundStyle(connection.isWorrying ? Color.caution : .quiet)
            if connection.isWorrying, let next = connection.nextDeparture {
                Text("If you miss it, the next one leaves at \(Date(timeIntervalSince1970: next).cityTime)")
                    .font(.caption).foregroundStyle(.caution)
            }
        }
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
