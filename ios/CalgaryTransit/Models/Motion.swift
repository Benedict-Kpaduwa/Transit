import CoreLocation
import Foundation

/// A line on the map that can be asked "where is 1,250 metres along?"
/// The twin of frontend/src/lib/track-path.ts.
struct TrackPath: Decodable {
    let coordinates: [CLLocationCoordinate2D]
    let distances: [Double]    // metres from the start

    enum CodingKeys: String, CodingKey { case coordinates, distances }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let pairs = try c.decode([[Double]].self, forKey: .coordinates)
        try self.init(pairs.compactMap(GeoGeometry.coordinate), c.decode([Double].self, forKey: .distances))
    }

    init(_ coordinates: [CLLocationCoordinate2D], _ distances: [Double]) throws {
        guard coordinates.count > 1, coordinates.count == distances.count else {
            throw DecodingError.dataCorrupted(.init(codingPath: [], debugDescription: "Not a line"))
        }
        self.coordinates = coordinates
        self.distances = distances
    }

    func at(_ distance: Double) -> CLLocationCoordinate2D {
        var lo = 0, hi = distances.count - 1
        while hi - lo > 1 {
            let mid = (lo + hi) / 2
            if distances[mid] <= distance { lo = mid } else { hi = mid }
        }
        let span = distances[hi] - distances[lo]
        let t = span > 0 ? min(1, max(0, (distance - distances[lo]) / span)) : 0
        return coordinates[lo].toward(coordinates[hi], t)
    }
}

extension CLLocationCoordinate2D {
    func toward(_ other: Self, _ t: Double) -> Self {
        .init(latitude: latitude + (other.latitude - latitude) * t,
              longitude: longitude + (other.longitude - longitude) * t)
    }

    func meters(to other: Self) -> Double {
        CLLocation(latitude: latitude, longitude: longitude)
            .distance(from: CLLocation(latitude: other.latitude, longitude: other.longitude))
    }
}

/// One vehicle gliding from where it was drawn to where it was last reported,
/// taking as long as the reports are apart. Trains keep to their track.
struct Glide {
    private static let snap = 900.0    // metres: further than this is a correction, not a journey
    private static let usual = 15.0

    private(set) var target: CLLocationCoordinate2D
    private var start: CLLocationCoordinate2D
    private var path: TrackPath?
    private var startDistance = 0.0
    private var targetDistance = 0.0
    private var shape: String?
    private var began: Date
    private var lasts = 0.0

    init(_ vehicle: Vehicle, now: Date) {
        target = vehicle.coordinate
        start = target
        shape = vehicle.shapeId
        targetDistance = vehicle.shapeDistance ?? 0
        startDistance = targetDistance
        began = now
    }

    mutating func move(to vehicle: Vehicle, path track: TrackPath?, now: Date) {
        let new = vehicle.coordinate
        guard new.meters(to: target) > 0.5 else { return }
        let here = at(now), along = distance(now)
        let jump = here.meters(to: new) > Self.snap
        let sameTrack = shape != nil && shape == vehicle.shapeId
        lasts = jump ? 0 : (lasts == 0 ? Self.usual : min(65, max(1, now.timeIntervalSince(began))))
        path = sameTrack && !jump ? track : nil
        start = here
        startDistance = along
        target = new
        targetDistance = vehicle.shapeDistance ?? 0
        shape = vehicle.shapeId
        began = now
    }

    private func progress(_ now: Date) -> Double {
        lasts > 0 ? min(1, max(0, now.timeIntervalSince(began) / lasts)) : 1
    }

    private func distance(_ now: Date) -> Double {
        startDistance + (targetDistance - startDistance) * progress(now)
    }

    func at(_ now: Date) -> CLLocationCoordinate2D {
        let t = progress(now)
        if t >= 1 { return target }
        return path?.at(distance(now)) ?? start.toward(target, t)
    }
}
