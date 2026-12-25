import Foundation
import SwiftUI
import CoreLocation

struct TripPlace: Codable {
    let name: String?
    let stopId: String?
    let coordinate: CLLocationCoordinate2D?
    /// Only for the stops along a ride.
    let time: Date?

    enum CodingKeys: String, CodingKey { case name, stopId, coordinates, time }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.lossyString(.name)
        stopId = c.lossyString(.stopId)
        coordinate = (try? c.decode([Double].self, forKey: .coordinates)).flatMap(GeoGeometry.coordinate)
        time = c.lossyDate(.time)
    }

    init(name: String, coordinate: CLLocationCoordinate2D) {
        self.name = name
        self.coordinate = coordinate
        stopId = nil
        time = nil
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(name, forKey: .name)
        try c.encodeIfPresent(stopId, forKey: .stopId)
        try c.encodeIfPresent(coordinate.map { [$0.longitude, $0.latitude] }, forKey: .coordinates)
        try c.encodeIfPresent(time?.timeIntervalSince1970, forKey: .time)
    }
}

/// Encodable as well, so a trip under way survives the app being closed.
struct TripSegment: Codable, Identifiable {
    let id = UUID()
    let type: String
    let instruction: String?
    let vehicleType: String?
    let routeShortName: String?
    let line: String?
    let color: String?
    let headsign: String?
    let tripId: String?
    /// Whether the ride can be made without stairs. Nil when nobody has said.
    let stepFree: Bool?
    let stops: [TripPlace]
    let from: TripPlace?
    let to: TripPlace?
    let numStops: Int?
    let duration: Double          // seconds
    let distance: Double?         // metres (walk)
    let departureTime: Date?
    let arrivalTime: Date?
    let path: [CLLocationCoordinate2D]
    let routeId: String?
    /// Only for driving and cycling to transit: how long parking takes, and what it costs.
    let parkingSeconds: Double?
    let parkingFee: String?       // "yes", "no", "some"
    /// How likely the change onto this ride is to work.
    let connection: Connection?
    let alerts: [Notice]

    struct Notice: Codable, Identifiable {
        let id: String
        let title: String
        let description: String?
    }

    /// A change of vehicles, and how it usually turns out.
    struct Connection: Codable {
        let spareSeconds: Double
        /// How often it works. Nil until enough has been recorded.
        let percent: Int?
        let level: String?        // "likely", "tight", "risky"
        let nextDeparture: Double?

        var spare: String {
            spareSeconds < 60 ? String(localized: "under a minute") : Arrival.format(minutes: Int((spareSeconds / 60).rounded()))
        }
        var isWorrying: Bool { level == "tight" || level == "risky" }
    }

    /// On a train or bus, rather than under their own steam.
    var isRide: Bool { type == "transit" }
    var isWalk: Bool { type == "walk" }
    /// Getting there, and parking.
    var travelTime: Double { duration + (parkingSeconds ?? 0) }
    var icon: String {
        switch type {
        case "walk": "figure.walk"
        case "drive": "car.fill"
        case "bike": "bicycle"
        default: isCTrain ? "tram.fill" : "bus.fill"
        }
    }
    /// "Walk", "Drive", "Bike" or "Ride".
    var kind: String {
        switch type {
        case "walk": String(localized: "Walk")
        case "drive": String(localized: "Drive")
        case "bike": String(localized: "Bike")
        default: String(localized: "Ride")
        }
    }
    /// "Red Line", or "Route 9".
    var routeName: String {
        line ?? (isCTrain ? City.named(City.current.rail) : String(localized: "Route \(routeShortName ?? "?")"))
    }
    var isCTrain: Bool { vehicleType == "CTrain" }

    var tint: Color {
        if !isRide { return .secondary }
        return Color(hex: color) ?? .busGrey
    }

    var badgeText: String { City.named(routeShortName ?? "?") }

    var minutes: Int { max(1, Int((duration / 60).rounded())) }

    enum CodingKeys: String, CodingKey {
        case type, instruction, vehicleType, routeShortName, line, color, headsign
        case tripId, stepFree, stops, from, to, numStops, duration, distance, departureTime, arrivalTime, geometry
        case routeId, parkingSeconds, parkingFee, connection, alerts
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        type = (try? c.decode(String.self, forKey: .type)) ?? "transit"
        instruction = c.lossyString(.instruction)
        vehicleType = c.lossyString(.vehicleType)
        routeShortName = c.lossyString(.routeShortName)
        line = c.lossyString(.line)
        color = c.lossyString(.color)
        headsign = c.lossyString(.headsign)
        tripId = c.lossyString(.tripId)
        stepFree = try? c.decode(Bool.self, forKey: .stepFree)
        stops = (try? c.decode([TripPlace].self, forKey: .stops)) ?? []
        from = try? c.decode(TripPlace.self, forKey: .from)
        to = try? c.decode(TripPlace.self, forKey: .to)
        numStops = c.lossyDouble(.numStops).map(Int.init)
        duration = c.lossyDouble(.duration) ?? 0
        distance = c.lossyDouble(.distance)
        departureTime = c.lossyDate(.departureTime)
        arrivalTime = c.lossyDate(.arrivalTime)

        routeId = c.lossyString(.routeId)
        parkingSeconds = c.lossyDouble(.parkingSeconds)
        parkingFee = c.lossyString(.parkingFee)
        connection = try? c.decode(Connection.self, forKey: .connection)
        alerts = (try? c.decode([Notice].self, forKey: .alerts)) ?? []

        var coords = (try? c.decode(GeoGeometry.self, forKey: .geometry))?.lines.first ?? []
        if coords.count < 2, let a = from?.coordinate, let b = to?.coordinate {
            coords = [a, b]   // no usable shape: straight line between the two stops
        }
        path = coords
    }

    /// Cycling the whole way.
    init(cycling directions: Directions, from: TripPlace, to: TripPlace, depart: Date) {
        type = "bike"
        instruction = String(localized: "Cycle to \(to.name ?? "")")
        vehicleType = nil; routeShortName = nil; line = nil; color = nil; headsign = nil
        tripId = nil; stepFree = nil; stops = []; numStops = nil; routeId = nil
        parkingSeconds = nil; parkingFee = nil; connection = nil; alerts = []
        self.from = from
        self.to = to
        duration = directions.duration
        distance = directions.distance
        departureTime = depart
        arrivalTime = depart + directions.duration
        path = directions.geometry.lines.first ?? []
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(type, forKey: .type)
        try c.encodeIfPresent(instruction, forKey: .instruction)
        try c.encodeIfPresent(vehicleType, forKey: .vehicleType)
        try c.encodeIfPresent(routeShortName, forKey: .routeShortName)
        try c.encodeIfPresent(line, forKey: .line)
        try c.encodeIfPresent(color, forKey: .color)
        try c.encodeIfPresent(headsign, forKey: .headsign)
        try c.encodeIfPresent(tripId, forKey: .tripId)
        try c.encodeIfPresent(stepFree, forKey: .stepFree)
        try c.encode(stops, forKey: .stops)
        try c.encodeIfPresent(from, forKey: .from)
        try c.encodeIfPresent(to, forKey: .to)
        try c.encodeIfPresent(numStops, forKey: .numStops)
        try c.encode(duration, forKey: .duration)
        try c.encodeIfPresent(distance, forKey: .distance)
        try c.encodeIfPresent(departureTime?.timeIntervalSince1970, forKey: .departureTime)
        try c.encodeIfPresent(arrivalTime?.timeIntervalSince1970, forKey: .arrivalTime)
        try c.encode(GeoGeometry(line: path), forKey: .geometry)
        try c.encodeIfPresent(routeId, forKey: .routeId)
        try c.encodeIfPresent(parkingSeconds, forKey: .parkingSeconds)
        try c.encodeIfPresent(parkingFee, forKey: .parkingFee)
        try c.encodeIfPresent(connection, forKey: .connection)
        try c.encode(alerts, forKey: .alerts)
    }
}

struct TripSummary: Codable {
    init(duration: Double, depart: Date) {
        totalDuration = duration
        totalWalkingDistanceText = nil; transitLine = nil; numTransfers = nil; fare = nil
        departAt = depart
        arriveAt = depart + duration
    }

    let totalDuration: Double
    let totalWalkingDistanceText: String?
    let transitLine: String?
    let numTransfers: Int?
    let fare: String?
    let departAt: Date?
    let arriveAt: Date?

    enum CodingKeys: String, CodingKey {
        case totalDuration, totalWalkingDistanceText, transitLine, numTransfers, fare, departAt, arriveAt
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        totalDuration = c.lossyDouble(.totalDuration) ?? 0
        totalWalkingDistanceText = c.lossyString(.totalWalkingDistanceText)
        transitLine = c.lossyString(.transitLine)
        numTransfers = c.lossyDouble(.numTransfers).map(Int.init)
        fare = c.lossyString(.fare)
        departAt = c.lossyDate(.departAt)
        arriveAt = c.lossyDate(.arriveAt)
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(totalDuration, forKey: .totalDuration)
        try c.encodeIfPresent(totalWalkingDistanceText, forKey: .totalWalkingDistanceText)
        try c.encodeIfPresent(transitLine, forKey: .transitLine)
        try c.encodeIfPresent(numTransfers, forKey: .numTransfers)
        try c.encodeIfPresent(fare, forKey: .fare)
        try c.encodeIfPresent(departAt?.timeIntervalSince1970, forKey: .departAt)
        try c.encodeIfPresent(arriveAt?.timeIntervalSince1970, forKey: .arriveAt)
    }
}

/// The server's directions for one way of travelling.
struct Directions: Decodable {
    let duration: Double
    let distance: Double
    let geometry: GeoGeometry
}

/// A route the rider would rather not take.
struct AvoidedRoute: Hashable, Identifiable {
    let id: String
    let name: String
}

struct TripRoute: Codable, Identifiable {
    let id = UUID()
    let segments: [TripSegment]
    let summary: TripSummary
    /// Lines it goes around because they aren't running.
    var avoids: [String]?
    /// Lines it needs that aren't running.
    var disrupted: [String]?

    /// The change most likely to go wrong, if any is. Unknown odds with little time count as even.
    var worstConnection: TripSegment.Connection? {
        segments.compactMap(\.connection).filter(\.isWorrying).min { ($0.percent ?? 50) < ($1.percent ?? 50) }
    }

    /// What is unusual about it, in words: a line that's down, or a change that may not work.
    var warnings: [Warning] {
        var found: [Warning] = []
        if let avoids, !avoids.isEmpty {
            found.append(.init(text: String(localized: "Goes around the disruption on \(avoids.joined(separator: ", "))"), good: true))
        }
        if let disrupted, !disrupted.isEmpty {
            found.append(.init(text: String(localized: "Disrupted: part of \(disrupted.joined(separator: ", ")) isn't running"), severe: true))
        } else if let c = worstConnection {
            found.append(.init(text: c.percent.map {
                c.level == "risky"
                    ? String(localized: "Risky change: works about \($0)% of the time")
                    : String(localized: "Tight change: works about \($0)% of the time")
            } ?? String(localized: "Tight change: \(c.spare)")))
        }
        return found
    }

    struct Warning: Hashable {
        let text: String
        var good = false
        var severe = false
    }

    var minutes: Int { max(1, Int((summary.totalDuration / 60).rounded())) }

    var coordinates: [CLLocationCoordinate2D] { segments.flatMap(\.path) }

    enum CodingKeys: String, CodingKey { case segments, summary, avoids, disrupted }
}

struct TripPlanResponse: Decodable {
    let success: Bool
    let error: String?
    let suggestion: String?
    let routes: [TripRoute]

    enum CodingKeys: String, CodingKey { case success, error, suggestion, routes, segments, summary }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        success = (try? c.decode(Bool.self, forKey: .success)) ?? false
        error = try? c.decode(String.self, forKey: .error)
        suggestion = try? c.decode(String.self, forKey: .suggestion)

        if let routes = try? c.decode([TripRoute].self, forKey: .routes), !routes.isEmpty {
            self.routes = routes
        } else if let segments = try? c.decode([TripSegment].self, forKey: .segments),
                  let summary = try? c.decode(TripSummary.self, forKey: .summary) {
            // The GTFS fallback planner returns a single plan at the top level.
            routes = [TripRoute(segments: segments, summary: summary)]
        } else {
            routes = []
        }
    }
}

/// When a trip is for.
enum TripTime: Hashable {
    case now, leave(Date), arrive(Date)

    enum Kind: String, CaseIterable, Identifiable {
        case now, leave, arrive
        var id: Self { self }
        var name: String {
            switch self {
            case .now: String(localized: "Leave now")
            case .leave: String(localized: "Leave at")
            case .arrive: String(localized: "Arrive by")
            }
        }
    }

    var kind: Kind {
        switch self {
        case .now: .now
        case .leave: .leave
        case .arrive: .arrive
        }
    }

    var date: Date? {
        switch self {
        case .now: nil
        case .leave(let date), .arrive(let date): date
        }
    }

    init(_ kind: Kind, _ date: Date) {
        switch kind {
        case .now: self = .now
        case .leave: self = .leave(date)
        case .arrive: self = .arrive(date)
        }
    }
}

// MARK: - A trip as it is running now

struct LiveTrip: Decodable {
    struct Stop: Decodable {
        let stopId: String
        let name: String?
        let scheduled: Date
        let time: Date
        let passed: Bool
        let skipped: Bool

        enum CodingKeys: String, CodingKey { case stopId, name, scheduled, time, passed, skipped }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            guard let time = c.lossyDate(.time) else {
                throw DecodingError.dataCorruptedError(forKey: .time, in: c, debugDescription: "No time")
            }
            stopId = c.lossyString(.stopId) ?? ""
            name = c.lossyString(.name)
            self.time = time
            scheduled = c.lossyDate(.scheduled) ?? time
            passed = (try? c.decode(Bool.self, forKey: .passed)) ?? false
            skipped = (try? c.decode(Bool.self, forKey: .skipped)) ?? false
        }
    }

    let tripId: String
    let realtime: Bool
    let cancelled: Bool
    let stops: [Stop]
}

struct ServiceAlert: Decodable, Identifiable {
    let id: String
    let title: String
    let description: String?
    let routes: [String]
}

struct AlertsResponse: Decodable {
    let alerts: [ServiceAlert]
}
