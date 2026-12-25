import SwiftUI
import MapKit
import Observation
import UIKit

struct PlaceRef: Hashable, Codable {
    let name: String
    let subtitle: String
    let latitude: Double
    let longitude: Double

    var coordinate: CLLocationCoordinate2D { .init(latitude: latitude, longitude: longitude) }

    init(name: String, subtitle: String, coordinate: CLLocationCoordinate2D) {
        self.name = name
        self.subtitle = subtitle
        latitude = coordinate.latitude
        longitude = coordinate.longitude
    }

    init(_ item: MKMapItem) {
        let p = item.placemark
        self.init(
            name: item.name ?? p.name ?? String(localized: "Dropped pin"),
            subtitle: [p.subThoroughfare, p.thoroughfare, p.locality].compactMap { $0 }.joined(separator: " "),
            coordinate: p.coordinate
        )
    }
}

enum SheetRoute: Hashable {
    case stop(StopRef)
    case place(PlaceRef)
    case planner
    case guide
    case vehicle(id: String)
    case network
}

enum TravelMode: CaseIterable, Identifiable {
    case transit, parkRide, bike, drive, walk
    var id: Self { self }
    var name: String {
        switch self {
        case .transit: String(localized: "Transit")
        case .parkRide: String(localized: "Park & ride")
        case .bike: String(localized: "Bike")
        case .drive: String(localized: "Drive")
        case .walk: String(localized: "Walk")
        }
    }
    /// Has trips with a train or bus in them, or could.
    var hasTrips: Bool { self != .walk && self != .drive }
    /// How they get to the first stop, as the server calls it.
    var access: String { self == .parkRide ? "car" : self == .bike ? "bike" : "walk" }
    var icon: String {
        switch self {
        case .transit: "tram.fill"
        case .parkRide: "parkingsign.circle.fill"
        case .bike: "bicycle"
        case .walk: "figure.walk"
        case .drive: "car.fill"
        }
    }
}

@MainActor
@Observable
final class AppModel {
    /// Fixed for this model's life: another city means another model.
    let city = City.current
    /// The cities to choose from.
    var cities = City.running
    /// What live data the city's server has.
    var live = LiveSources(buses: true, alerts: true)

    let api = APIClient.shared
    let location: LocationManager
    let guide: TripGuide
    let saved: SavedStore
    let commute: CommuteKeeper

    /// Service alerts in effect, across every route.
    var alerts: [ServiceAlert] = []

    init() {
        let large = UITraitCollection.current.preferredContentSizeCategory.isAccessibilityCategory
        collapsed = .height(large ? 210 : 150)
        sheetDetent = collapsed
        location = LocationManager()
        guide = TripGuide(location: location)
        saved = SavedStore()
        commute = CommuteKeeper(saved: saved)
    }

    // Map data
    var stations: [Station] = []
    var tracks: [TrackLine] = []
    var ctrains: [Vehicle] = []
    var buses: [Vehicle] = []
    var showBuses = false
    /// Where each vehicle is drawn just now, on its way to where it was last reported.
    private(set) var drawn: [String: CLLocationCoordinate2D] = [:]
    private var glides: [String: Glide] = [:]
    private var tracksByShape: [String: TrackPath] = [:]
    var mapIsZoomedIn = false
    var camera: MapCameraPosition = .region(MKCoordinateRegion(
        center: City.current.coordinate,
        span: MKCoordinateSpan(latitudeDelta: 0.22, longitudeDelta: 0.22)
    ))

    var currentCamera: MapCamera?
    var visibleRegion: MKCoordinateRegion?
    var is3D = false
    var satellite = false
    private var centeredOnUser = false
    private var needsLocation = false

    // Sheet
    var path: [SheetRoute] = []
    /// The search field and a glimpse of what's below, taller when text is very large.
    let collapsed: PresentationDetent
    var sheetDetent: PresentationDetent

    // Nearby departures
    var nearby: [NearbyStop] = []
    var nearbyLoading = false
    var nearbyError: String?

    // Pin + planned trip drawn on the map
    var pin: PlaceRef?
    var mode: TravelMode = .transit
    var when: TripTime = .now
    /// Routes they'd rather go without, for this trip only.
    var avoided: [AvoidedRoute] = []
    var origin: PlaceRef?              // nil means "my location"
    var destination: PlaceRef?
    var tripRoutes: [TripRoute] = []
    var selectedTripIndex = 0
    var appleRoute: MKRoute?           // walk / drive result
    var planning = false
    var planError: String?

    private var lastNearbyFetch: CLLocationCoordinate2D?

    var selectedTrip: TripRoute? {
        tripRoutes.indices.contains(selectedTripIndex) ? tripRoutes[selectedTripIndex] : nil
    }

    /// The trip drawn on the map: the one being looked at, or else the one under way.
    var shownTrip: TripRoute? { selectedTrip ?? guide.route }

    var hasRouteOnMap: Bool { shownTrip != nil || appleRoute != nil }

    // MARK: Loading

    func start() async {
        location.start()
        guide.resume()
        if guide.isActive { openGuide() }
        async let s: Void = loadStatic()
        async let n: Void = refreshNearby(force: true)
        async let c: Void = loadCities()
        _ = await (s, n, c)
    }

    private func loadCities() async {
        if let ids = try? await api.cities() {
            City.remember(running: ids)
            cities = City.running
        }
        if let live = try? await api.liveSources() { self.live = live }
    }

    /// The city the rider is standing in, when it isn't the one on screen.
    var cityHere: City? {
        guard let here = location.location?.coordinate, !city.contains(here) else { return nil }
        return cities.first { $0.contains(here) }
    }

    private func loadStatic() async {
        // The backend loads GTFS in the background after boot, so retry a few times.
        for attempt in 0..<4 {
            if let stations = try? await api.lrtStations(), !stations.isEmpty {
                self.stations = stations
                self.tracks = (try? await api.lrtTracks()) ?? []
                return
            }
            try? await Task.sleep(for: .seconds(Double(attempt + 1) * 2))
        }
    }

    /// Polls vehicle positions while the map is on screen.
    func pollVehicles() async {
        while !Task.isCancelled {
            if let t = try? await api.ctrains() { ctrains = t }
            if showBuses, let b = try? await api.buses() { buses = b }
            await loadShapes()
            moveVehicles()
            try? await Task.sleep(for: .seconds(15))
        }
    }

    func loadBuses() async {
        if let b = try? await api.buses() { buses = b }
        moveVehicles()
    }

    func vehicle(_ id: String) -> Vehicle? {
        ctrains.first { $0.id == id } ?? buses.first { $0.id == id }
    }

    private func loadShapes() async {
        for id in Set(ctrains.compactMap(\.shapeId)) where tracksByShape[id] == nil {
            tracksByShape[id] = try? await api.shape(id)
        }
    }

    private func moveVehicles() {
        let now = Date()
        var next: [String: Glide] = [:]
        for vehicle in ctrains + (showBuses ? buses : []) {
            var glide = glides[vehicle.id] ?? Glide(vehicle, now: now)
            glide.move(to: vehicle, path: vehicle.shapeId.flatMap { tracksByShape[$0] }, now: now)
            next[vehicle.id] = glide
        }
        glides = next
        drawVehicles(now)
    }

    private func drawVehicles(_ now: Date) {
        // With Reduce Motion on they go straight to where they were reported.
        drawn = glides.mapValues { reduceMotion ? $0.target : $0.at(now) }
    }

    /// Close up, only what's in view and a little beyond: drawing the rest costs battery.
    func onMap(_ vehicles: [Vehicle]) -> [Vehicle] {
        guard mapIsZoomedIn, let region = visibleRegion else { return vehicles }
        return vehicles.filter {
            let at = drawn[$0.id] ?? $0.coordinate
            return abs(at.latitude - region.center.latitude) < region.span.latitudeDelta
                && abs(at.longitude - region.center.longitude) < region.span.longitudeDelta
        }
    }

    /// Small steps, each one glided into the next. Zoomed out, a second's
    /// travel is less than a pixel, so they come less often.
    func glideVehicles() async {
        while !Task.isCancelled {
            let step = mapIsZoomedIn ? 1.0 : 5.0
            try? await Task.sleep(for: .seconds(step))
            guard !reduceMotion, !glides.isEmpty else { continue }
            withAnimation(.linear(duration: step)) { drawVehicles(Date(timeIntervalSinceNow: step)) }
        }
    }

    private var reduceMotion: Bool { UIAccessibility.isReduceMotionEnabled }

    /// Move the map, without the flight for riders who asked for less motion.
    private func moveCamera(_ position: MapCameraPosition) {
        withAnimation(reduceMotion ? nil : .default) { camera = position }
    }

    /// For riders who can't see that something changed further down the screen.
    private func announce(_ message: String) {
        UIAccessibility.post(notification: .announcement, argument: message)
    }

    func pollAlerts() async {
        while !Task.isCancelled {
            if let found = try? await api.alerts() {
                alerts = found
                // They are on the home screen now, so don't notify about them later.
                _ = saved.takeNew(found)
            }
            try? await Task.sleep(for: .seconds(120))
        }
    }

    func refreshNearby(force: Bool = false) async {
        let center = location.location?.coordinate ?? city.coordinate
        if !force, let last = lastNearbyFetch,
           CLLocation(latitude: last.latitude, longitude: last.longitude)
            .distance(from: CLLocation(latitude: center.latitude, longitude: center.longitude)) < 150 {
            return
        }
        nearbyLoading = nearby.isEmpty
        defer { nearbyLoading = false }
        do {
            nearby = try await api.nearby(center)
            nearbyError = nil
            lastNearbyFetch = center
        } catch {
            nearbyError = error.localizedDescription
        }
    }

    // MARK: Map controls

    /// Centre on the user the first time a GPS fix arrives, unless they've already opened something.
    func locationUpdated() {
        // Directions asked for before there was a fix.
        if needsLocation, path.last == .planner { Task { await plan() } }
        guard !centeredOnUser, path.isEmpty, let here = location.location, city.contains(here.coordinate) else { return }  // only fixes LocationManager accepted as accurate/fresh
        centeredOnUser = true
        centerOnUser()
    }

    func centerOnUser() {
        guard let loc = location.location else {
            location.start()
            return
        }
        moveCamera(.camera(MapCamera(centerCoordinate: loc.coordinate, distance: 2500, heading: 0, pitch: is3D ? 60 : 0)))
    }

    func toggle3D() {
        is3D.toggle()
        let cam = currentCamera ?? MapCamera(centerCoordinate: city.coordinate, distance: 8000)
        moveCamera(.camera(MapCamera(
            centerCoordinate: cam.centerCoordinate,
            distance: is3D ? min(cam.distance, 3000) : cam.distance,
            heading: cam.heading,
            pitch: is3D ? 60 : 0
        )))
    }

    // MARK: Navigation

    func open(_ ref: StopRef) {
        path = [.stop(ref)]
        sheetDetent = .medium
        moveCamera(.camera(MapCamera(centerCoordinate: ref.coordinate, distance: 1800)))
    }

    func open(_ station: Station) {
        open(StopRef(kind: .station(name: station.name, line: station.arrivalsLineFilter), title: station.name,
                     latitude: station.latitude, longitude: station.longitude))
    }

    func open(_ vehicle: Vehicle) {
        path = [.vehicle(id: vehicle.id)]
        center(on: vehicle)
    }

    func center(on vehicle: Vehicle) {
        sheetDetent = .medium
        let at = drawn[vehicle.id] ?? vehicle.coordinate
        moveCamera(.camera(MapCamera(centerCoordinate: at, distance: 2500)))
    }

    func show(place: PlaceRef) {
        pin = place
        path = [.place(place)]
        sheetDetent = .medium
        moveCamera(.camera(MapCamera(centerCoordinate: place.coordinate, distance: 2500)))
    }

    func openGuide() {
        path = [.guide]
        sheetDetent = .medium
        if let route = guide.route { fit(route.coordinates) }
    }

    func startTrip() {
        guard let selectedTrip, let destination else { return }
        guide.start(selectedTrip, to: destination)
        openGuide()
    }

    func endTrip() {
        guide.stop()
        goHome()
    }

    /// Plan again from where they are now.
    func replan() {
        guard let destination = guide.destination else { return }
        let from = guide.hasLocation ? nil : guide.fallbackOrigin
        guide.stop()
        mode = .transit
        path = []
        startDirections(to: destination, from: from)
    }

    func startDirections(to place: PlaceRef, from start: PlaceRef? = nil, when: TripTime = .now) {
        self.when = when
        destination = place
        pin = place
        origin = start
        avoided = []
        clearRoute()
        if path.last != .planner { path.append(.planner) }
        sheetDetent = .medium
        Task { await plan() }
    }

    /// The commute's next trip, in the planner.
    func openCommute() {
        guard let home = saved[.home], let work = saved[.work], let next = commute.next,
              let direction = next.direction, let target = next.target else { return }
        mode = .transit
        let when: TripTime = target < Date() ? .now : direction == .work ? .arrive(target) : .leave(target)
        startDirections(to: direction == .work ? work : home, from: direction == .work ? home : work, when: when)
    }

    func goHome() {
        path = []
        pin = nil
        destination = nil
        origin = nil
        when = .now
        avoided = []
        clearRoute()
        sheetDetent = collapsed
    }

    func clearRoute() {
        tripRoutes = []
        selectedTripIndex = 0
        appleRoute = nil
        planError = nil
    }

    // MARK: Trip planning

    private var originCoordinate: CLLocationCoordinate2D? {
        origin?.coordinate ?? location.location?.coordinate
    }

    func plan() async {
        guard let destination else { return }
        planError = nil
        clearRouteKeepingError()
        needsLocation = originCoordinate == nil
        guard let from = originCoordinate else {
            planError = String(localized: "Your location isn't available. Choose a starting point.")
            announce(planError!)
            return
        }
        planning = true
        defer {
            planning = false
            if !Task.isCancelled { announce(planOutcome) }
        }

        let to = destination.coordinate

        switch mode {
        case .transit, .parkRide, .bike:
            let asked = mode
            async let wholeWay = asked == .bike ? api.cycling(from: from, to: to) : nil
            do {
                let response = try await api.planTrip(
                    from: from, to: to, stepFree: saved.stepFree, when: when,
                    access: asked.access, avoid: avoided.map(\.id))
                var routes = response.success ? response.routes : []
                if let directions = await wholeWay {
                    routes.append(cycled(directions, from: from, to: destination))
                    routes.sort { $0.summary.totalDuration < $1.summary.totalDuration }
                }
                // They may have tapped another way meanwhile.
                guard !Task.isCancelled, mode == asked else { return }
                if !routes.isEmpty {
                    tripRoutes = routes
                    selectedTripIndex = 0
                    fit(routes[0].coordinates)
                } else {
                    planError = [response.error, response.suggestion].compactMap { $0 }.joined(separator: ". ")
                }
            } catch {
                planError = error.localizedDescription
            }
        case .walk, .drive:
            let request = MKDirections.Request()
            request.source = MKMapItem(placemark: MKPlacemark(coordinate: from))
            request.destination = MKMapItem(placemark: MKPlacemark(coordinate: to))
            request.transportType = mode == .walk ? .walking : .automobile
            do {
                let response = try await MKDirections(request: request).calculate()
                appleRoute = response.routes.first
                if let route = appleRoute {
                    moveCamera(.rect(route.polyline.boundingMapRect.insetBy(dx: -1500, dy: -1500)))
                }
            } catch {
                planError = String(localized: "No route found.")
            }
        }
    }

    private var planOutcome: String {
        if let planError { return planError.isEmpty ? String(localized: "No route found.") : planError }
        let found = mode.hasTrips ? tripRoutes.count : appleRoute == nil ? 0 : 1
        return found == 1 ? String(localized: "1 route found") : String(localized: "\(found) routes found")
    }

    /// Cycling all the way, in the same form as trips that take a train for part of it.
    private func cycled(_ directions: Directions, from: CLLocationCoordinate2D, to: PlaceRef) -> TripRoute {
        let depart: Date = switch when {
        case .now: .now
        case .leave(let at): at
        case .arrive(let by): by - directions.duration
        }
        let start = TripPlace(name: origin?.name ?? String(localized: "My Location"), coordinate: from)
        return TripRoute(
            segments: [TripSegment(cycling: directions, from: start,
                                   to: TripPlace(name: to.name, coordinate: to.coordinate), depart: depart)],
            summary: TripSummary(duration: directions.duration, depart: depart))
    }

    func avoid(_ segment: TripSegment) {
        guard let id = segment.routeId else { return }
        avoided.removeAll { $0.id == id }
        avoided.append(AvoidedRoute(id: id, name: segment.routeName))
        Task { await plan() }
    }

    func allow(_ route: AvoidedRoute) {
        avoided.removeAll { $0 == route }
        Task { await plan() }
    }

    private func clearRouteKeepingError() {
        tripRoutes = []
        selectedTripIndex = 0
        appleRoute = nil
    }

    func select(tripAt index: Int) {
        selectedTripIndex = index
        if let trip = selectedTrip { fit(trip.coordinates) }
    }

    private func fit(_ coords: [CLLocationCoordinate2D]) {
        guard !coords.isEmpty else { return }
        var rect = MKMapRect.null
        for c in coords {
            let p = MKMapPoint(c)
            rect = rect.union(MKMapRect(x: p.x, y: p.y, width: 0, height: 0))
        }
        moveCamera(.rect(rect.insetBy(dx: -rect.width * 0.2 - 800, dy: -rect.height * 0.35 - 800)))
    }
}
