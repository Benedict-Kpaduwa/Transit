import Foundation
import CoreLocation

enum APIError: LocalizedError {
    case badURL
    case http(Int)

    var errorDescription: String? {
        switch self {
        case .badURL: "Invalid request."
        case .http(let code): "The transit service returned an error (\(code))."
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
        if !query.isEmpty { comps.queryItems = query }
        guard let url = comps.url else { throw APIError.badURL }

        let (data, response) = try await URLSession.shared.data(from: url)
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

    func planTrip(from: CLLocationCoordinate2D, to: CLLocationCoordinate2D, stepFree: Bool) async throws -> TripPlanResponse {
        try await get("/trip/plan", query: [
            item("origin_lng", from.longitude), item("origin_lat", from.latitude),
            item("dest_lng", to.longitude), item("dest_lat", to.latitude),
            item("accessibility", stepFree ? "strict" : "none"),
        ])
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
