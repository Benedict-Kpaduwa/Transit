import Foundation
import CoreLocation

enum APIError: LocalizedError {
    case badURL
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .badURL: String(localized: "Invalid request.")
        case .http(let code): String(localized: "The transit service returned an error (\(code)).")
        }
    }
}

/// Thin client for the FastAPI backend in /backend.
struct APIClient {
    static let shared = APIClient()

    /// Set per build configuration in project.yml (API_BASE_URL) and read from Info.plist.
    private let server: String = {
        let raw = (Bundle.main.object(forInfoDictionaryKey: "API_BASE_URL") as? String) ?? "http://localhost:8000"
        return raw.hasSuffix("/") ? String(raw.dropLast()) : raw
    }()

    /// Deployed, the cities share an address; backend/dev.py gives each its own port.
    private var isDeployed: Bool { server.hasSuffix("/api") }

    /// The current city's part of the server.
    private var baseURL: String {
        if City.current == City.first { return server }
        if isDeployed { return "\(server)/\(City.current.id)" }
        guard var comps = URLComponents(string: server), let port = comps.port,
              let index = City.all.firstIndex(of: City.current) else { return server }
        comps.port = port + index
        return comps.string ?? server
    }

    private func get<T: Decodable>(_ path: String, query: [URLQueryItem] = [], from base: String? = nil) async throws -> T {
        guard var comps = URLComponents(string: (base ?? baseURL) + path) else { throw APIError.badURL }
        comps.queryItems = query + [item("lang", City.language)]
        guard let url = comps.url else { throw APIError.badURL }
        return try await send(URLRequest(url: url))
    }

    private func post<T: Decodable>(_ path: String, _ body: some Encodable) async throws -> T {
        guard var comps = URLComponents(string: baseURL + path) else { throw APIError.badURL }
        comps.queryItems = [item("lang", City.language)]
        guard let url = comps.url else { throw APIError.badURL }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder.api.encode(body)
        return try await send(request)
    }

    private func send<T: Decodable>(_ request: URLRequest) async throws -> T {
        let (data, response) = try await URLSession.shared.data(for: request)
        if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            throw APIError.http(http.statusCode)
        }
        return try JSONDecoder.api.decode(T.self, from: data)
    }

    private func item(_ name: String, _ value: some CustomStringConvertible) -> URLQueryItem {
        URLQueryItem(name: name, value: value.description)
    }

    /// The cities this server runs.
    func cities() async throws -> [String] {
        isDeployed ? try await get("/cities", from: server) : City.all.map(\.id)
    }

    func liveSources() async throws -> LiveSources {
        let r: HealthResponse = try await get("/health")
        return r.live
    }

    // MARK: Static map data

    func lrtStations() async throws -> [Station] {
        let fc: GeoFeatureCollection = try await get("/lrt/stations")
        return fc.stations
    }

    func lrtTracks() async throws -> [TrackLine] {
        let fc: GeoFeatureCollection = try await get("/lrt/tracks")
        return fc.tracks
    }

    func shape(_ id: String) async throws -> TrackPath {
        try await get("/shapes/\(id.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? id)")
    }

    // MARK: Live data

    func ctrains() async throws -> [Vehicle] {
        let r: VehiclesResponse = try await get("/vehicles/ctrains")
        return r.vehicles
    }

    func buses() async throws -> [Vehicle] {
        let r: VehiclesResponse = try await get("/vehicles/buses")
        return r.vehicles
    }

    func nearby(_ c: CLLocationCoordinate2D, radius: Int = 800) async throws -> [NearbyStop] {
        let r: NearbyResponse = try await get("/arrivals/nearby", query: [
            item("lat", c.latitude), item("lng", c.longitude), item("radius", radius),
            item("limit_stops", 8), item("limit_arrivals", 4),
        ])
        return r.stops
    }

    func arrivals(for ref: StopRef) async throws -> [Arrival] {
        switch ref.kind {
        case .stop(let id):
            let encoded = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? id
            let r: StopArrivalsResponse = try await get("/arrivals/\(encoded)", query: [item("limit", 12)])
            return r.arrivals
        case .station(let name, let line):
            let encoded = name.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? name
            var q = [item("limit", 12)]
            if let line { q.append(item("line", line)) }
            let r: StationArrivalsResponse = try await get("/arrivals/station/\(encoded)", query: q)
            return r.arrivals
        }
    }

    // MARK: Trip planning

    func planTrip(from: CLLocationCoordinate2D, to: CLLocationCoordinate2D, stepFree: Bool,
                  when: TripTime = .now, access: String = "walk", avoid: [String] = []) async throws -> TripPlanResponse {
        var query = [
            item("origin_lng", from.longitude), item("origin_lat", from.latitude),
            item("dest_lng", to.longitude), item("dest_lat", to.latitude),
            item("accessibility", stepFree ? "strict" : "none"), item("access", access),
        ] + avoid.map { item("avoid", $0) }
        switch when {
        case .now: break
        case .leave(let at): query.append(item("leave_time", Int(at.timeIntervalSince1970)))
        case .arrive(let by): query.append(item("arrive_by", Int(by.timeIntervalSince1970)))
        }
        return try await get("/trip/plan", query: query)
    }

    /// Cycling the whole way. Nil when there's no route.
    func cycling(from: CLLocationCoordinate2D, to: CLLocationCoordinate2D) async -> Directions? {
        try? await get("/directions/simple", query: [
            item("origin_lng", from.longitude), item("origin_lat", from.latitude),
            item("dest_lng", to.longitude), item("dest_lat", to.latitude), item("mode", "cycling"),
        ])
    }

    // MARK: Commute

    func commuteOptions(_ direction: Commute.Direction, from: PlaceRef, to: PlaceRef,
                        days: [Int], time: String) async throws -> [CommuteOption] {
        struct Question: Encodable {
            let direction: String, origin: [Double], destination: [Double], days: [Int], time: String
        }
        let r: CommuteOptionsResponse = try await post("/commute/options", Question(
            direction: direction.rawValue, origin: [from.longitude, from.latitude],
            destination: [to.longitude, to.latitude], days: days, time: time))
        return r.options
    }

    /// Nil when there is no way to go, so nothing to ask about.
    func nextCommute(_ commute: Commute) async throws -> NextCommute? {
        struct Plan: Encodable { let days: [Int], work: CommuteWay?, home: CommuteWay? }
        guard commute.isPossible else { return nil }
        return try await post("/commute/next", Plan(days: commute.days, work: commute.toWork?.way, home: commute.toHome?.way))
    }

    /// `near` is when the rider expects to be aboard; it settles which day's run is meant.
    func liveTrip(_ tripId: String, near: Date) async throws -> LiveTrip {
        let encoded = tripId.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? tripId
        return try await get("/trips/\(encoded)/live", query: [item("near", Int(near.timeIntervalSince1970))])
    }

    func alerts() async throws -> [ServiceAlert] {
        let r: AlertsResponse = try await get("/alerts")
        return r.alerts
    }
}
