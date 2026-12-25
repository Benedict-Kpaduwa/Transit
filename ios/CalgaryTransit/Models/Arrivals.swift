import Foundation
import SwiftUI
import CoreLocation

struct Arrival: Decodable, Identifiable, Hashable {
    let tripId: String?
    let routeShortName: String?
    let vehicleType: String?
    let line: String?
    let color: String?
    let headsign: String?
    let stopId: String?
    let stopName: String?
    let delayMinutes: Double
    let minutesAway: Int

    var id: String { "\(tripId ?? UUID().uuidString)|\(stopId ?? "")|\(minutesAway)" }
    var isCTrain: Bool { vehicleType == "CTrain" }

    var badgeColor: Color { Color(hex: color) ?? .busGrey }

    var badgeText: String { City.named((isCTrain ? line : nil) ?? routeShortName ?? "?") }

    var timeText: String { Arrival.format(minutes: minutesAway) }

    static func format(minutes: Int) -> String {
        if minutes <= 0 { return String(localized: "Now") }
        if minutes < 60 { return String(localized: "\(minutes) min") }
        let h = minutes / 60, m = minutes % 60
        return m == 0 ? String(localized: "\(h) hr") : String(localized: "\(h) hr \(m) min")
    }

    enum CodingKeys: String, CodingKey {
        case tripId, routeShortName, vehicleType, line, color, headsign
        case stopId, stopName, delayMinutes, minutesAway
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tripId = c.lossyString(.tripId)
        routeShortName = c.lossyString(.routeShortName)
        vehicleType = c.lossyString(.vehicleType)
        line = c.lossyString(.line)
        color = c.lossyString(.color)
        headsign = c.lossyString(.headsign)
        stopId = c.lossyString(.stopId)
        stopName = c.lossyString(.stopName)
        delayMinutes = c.lossyDouble(.delayMinutes) ?? 0
        minutesAway = Int(c.lossyDouble(.minutesAway) ?? 0)
    }
}

struct RouteBadge: Decodable, Identifiable, Hashable {
    let routeShortName: String?
    let vehicleType: String?
    let color: String?

    var id: String { "\(routeShortName ?? "")|\(vehicleType ?? "")" }
    var tint: Color { Color(hex: color) ?? .busGrey }

    enum CodingKeys: String, CodingKey { case routeShortName, vehicleType, color }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        routeShortName = c.lossyString(.routeShortName)
        vehicleType = c.lossyString(.vehicleType)
        color = c.lossyString(.color)
    }
}

struct StopInfo: Decodable, Hashable {
    let stopId: String
    let stopCode: String?
    let stopName: String
    let coordinates: Coordinates?
    let distanceMeters: Double?

    enum CodingKeys: String, CodingKey { case stopId, stopCode, stopName, coordinates, distanceMeters }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        stopId = c.lossyString(.stopId) ?? ""
        stopCode = c.lossyString(.stopCode)
        stopName = c.lossyString(.stopName) ?? String(localized: "Stop")
        coordinates = try? c.decode(Coordinates.self, forKey: .coordinates)
        distanceMeters = c.lossyDouble(.distanceMeters)
    }
}

struct NearbyStop: Decodable, Identifiable {
    let stop: StopInfo
    let routes: [RouteBadge]
    let arrivals: [Arrival]

    var id: String { stop.stopId }
}

struct NearbyResponse: Decodable {
    let stops: [NearbyStop]
}

struct StopArrivalsResponse: Decodable {
    let stop: StopInfo
    let arrivals: [Arrival]
}

struct StationArrivalsResponse: Decodable {
    struct Station: Decodable { let name: String }
    let station: Station
    let arrivals: [Arrival]
}

/// What the sheet navigates to when a stop or station is chosen.
struct StopRef: Hashable, Identifiable, Codable {
    enum Kind: Hashable, Codable {
        case stop(id: String)
        case station(name: String, line: String?)
    }

    let kind: Kind
    let title: String
    let latitude: Double
    let longitude: Double

    var id: String {
        switch kind {
        case .stop(let id): "stop-\(id)"
        case .station(let name, let line): "station-\(name)-\(line ?? "")"
        }
    }

    var coordinate: CLLocationCoordinate2D { .init(latitude: latitude, longitude: longitude) }
}

// MARK: - Vehicles

struct Vehicle: Decodable, Identifiable {
    struct Position: Decodable {
        let latitude: Double
        let longitude: Double
        let bearing: Double?

        enum CodingKeys: String, CodingKey { case latitude, longitude, bearing }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            guard let lat = c.lossyDouble(.latitude), let lon = c.lossyDouble(.longitude) else {
                throw DecodingError.dataCorruptedError(forKey: .latitude, in: c, debugDescription: "Missing position")
            }
            latitude = lat
            longitude = lon
            bearing = c.lossyDouble(.bearing)
        }
    }

    let vehicleId: String
    let routeId: String?
    let routeShortName: String?
    let line: String?
    let color: String?
    let headsign: String?
    let position: Position
    let tripId: String?
    let nextStop: String?
    let nextStopTime: Date?
    let delay: Double          // seconds
    let isTrain: Bool
    /// Where a train is on its track, for `/shapes/{id}`.
    let shapeId: String?
    let shapeDistance: Double?
    /// False when a train is where the timetable says, not where a prediction puts it.
    let realtime: Bool

    var id: String { vehicleId }
    var tint: Color { Color(hex: color) ?? .busGrey }
    var badgeText: String { City.named((isTrain ? line : nil) ?? routeShortName ?? "?") }
    /// "Red Line train", "Route 72 bus"
    var name: String {
        isTrain ? City.train(on: City.current.lines(named: line).first?.label) : City.bus(routeShortName)
    }
    var mark: String { City.current.lines(named: line).first?.mark ?? "" }
    var coordinate: CLLocationCoordinate2D { .init(latitude: position.latitude, longitude: position.longitude) }

    enum CodingKeys: String, CodingKey {
        case vehicleId, routeId, routeShortName, line, color, headsign, position, realtime
        case tripId, nextStop, nextStopTime, delaySeconds, vehicleType, shapeId, shapeDistance
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let id = c.lossyString(.vehicleId) else {
            throw DecodingError.dataCorruptedError(forKey: .vehicleId, in: c, debugDescription: "No vehicle id")
        }
        vehicleId = id
        routeId = c.lossyString(.routeId)
        routeShortName = c.lossyString(.routeShortName)
        line = c.lossyString(.line)
        color = c.lossyString(.color)
        headsign = c.lossyString(.headsign)
        position = try c.decode(Position.self, forKey: .position)
        tripId = c.lossyString(.tripId)
        nextStop = c.lossyString(.nextStop)
        nextStopTime = c.lossyDate(.nextStopTime)
        delay = c.lossyDouble(.delaySeconds) ?? 0
        isTrain = c.lossyString(.vehicleType) == "CTrain"
        shapeId = c.lossyString(.shapeId)
        shapeDistance = c.lossyDouble(.shapeDistance)
        realtime = (try? c.decode(Bool.self, forKey: .realtime)) ?? true
    }
}

struct VehiclesResponse: Decodable {
    /// Elements that fail to decode (a bus with no position, say) are dropped, not fatal.
    let vehicles: [Vehicle]

    enum CodingKeys: String, CodingKey { case vehicles }

    private struct Lossy<T: Decodable>: Decodable {
        let value: T?
        init(from decoder: Decoder) throws { value = try? T(from: decoder) }
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let raw = try c.decode([Lossy<Vehicle>].self, forKey: .vehicles)
        vehicles = raw.compactMap(\.value)
    }
}

/// Some cities publish live data only on request, so their server may have none.
struct LiveSources: Decodable {
    let buses: Bool
    let alerts: Bool
}

struct HealthResponse: Decodable {
    let live: LiveSources
}
