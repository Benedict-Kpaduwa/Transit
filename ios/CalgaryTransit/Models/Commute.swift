import Foundation

/// A rider's regular trip: the stops it uses and the walks between them. The
/// server is told these when it is asked about the next one, never an address.
struct CommuteWay: Codable, Hashable {
    struct Ride: Codable, Hashable {
        let fromStop: String
        let toStop: String
    }

    let time: String       // "09:00" on the city's clock
    let rides: [Ride]
    let walks: [Int]       // seconds: one before each ride, and one after the last
}

struct CommuteRide: Decodable, Hashable {
    let tripId: String
    let name: String
    let routeShortName: String?
    let line: String?
    let color: String?
    let from: String
    let to: String
    let departs: Date
    let scheduled: Date
    let realtime: Bool

    enum CodingKeys: String, CodingKey {
        case tripId, name, routeShortName, line, color, from, to, departs, scheduled, realtime
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let departs = c.lossyDate(.departs) else {
            throw DecodingError.dataCorruptedError(forKey: .departs, in: c, debugDescription: "No time")
        }
        self.departs = departs
        scheduled = c.lossyDate(.scheduled) ?? departs
        tripId = c.lossyString(.tripId) ?? ""
        routeShortName = c.lossyString(.routeShortName)
        name = c.lossyString(.name) ?? String(localized: "Route \(routeShortName ?? "?")")
        line = c.lossyString(.line)
        color = c.lossyString(.color)
        from = c.lossyString(.from) ?? String(localized: "the stop")
        to = c.lossyString(.to) ?? String(localized: "your stop")
        realtime = (try? c.decode(Bool.self, forKey: .realtime)) ?? false
    }

    var badgeText: String { City.named(line ?? routeShortName ?? "?") }
    var minutesLate: Int { Int((departs.timeIntervalSince(scheduled) / 60).rounded()) }
}

struct CommuteJourney: Decodable, Hashable {
    let leaveAt: Date
    let arriveAt: Date
    let late: Bool
    let rides: [CommuteRide]

    enum CodingKeys: String, CodingKey { case leaveAt, arriveAt, late, rides }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let leave = c.lossyDate(.leaveAt), let arrive = c.lossyDate(.arriveAt) else {
            throw DecodingError.dataCorruptedError(forKey: .leaveAt, in: c, debugDescription: "No times")
        }
        leaveAt = leave
        arriveAt = arrive
        late = (try? c.decode(Bool.self, forKey: .late)) ?? false
        rides = try c.decode([CommuteRide].self, forKey: .rides)
    }

    var minutes: Int { max(1, Int((arriveAt.timeIntervalSince(leaveAt) / 60).rounded())) }
}

struct CommuteOption: Decodable, Hashable {
    let way: CommuteWay
    let journey: CommuteJourney
}

struct CommuteOptionsResponse: Decodable {
    let options: [CommuteOption]
}

struct NextCommute: Decodable {
    let direction: Commute.Direction?
    /// When to be there (work), or to set off (home).
    let target: Date?
    /// A stop it used is gone, so it has to be worked out again.
    let outdated: Bool
    let journey: CommuteJourney?
    let cancelled: CommuteRide?
    let alerts: [ServiceAlert]

    enum CodingKeys: String, CodingKey { case direction, target, outdated, journey, cancelled, alerts }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        direction = try? c.decode(Commute.Direction.self, forKey: .direction)
        target = c.lossyDate(.target)
        outdated = (try? c.decode(Bool.self, forKey: .outdated)) ?? false
        journey = try? c.decode(CommuteJourney.self, forKey: .journey)
        cancelled = try? c.decode(CommuteRide.self, forKey: .cancelled)
        alerts = (try? c.decode([ServiceAlert].self, forKey: .alerts)) ?? []
    }
}

/// The commute as saved on the phone.
struct Commute: Codable, Hashable {
    enum Direction: String, Codable, CaseIterable { case work, home }

    /// One direction, as it runs on an ordinary day.
    struct Leg: Codable, Hashable {
        let way: CommuteWay
        let leave: String      // "08:12"
        let ride: String       // "Red Line from Tuscany Station"

        init(way: CommuteWay, leave: String, ride: String) {
            self.way = way
            self.leave = leave
            self.ride = ride
        }

        init?(_ option: CommuteOption?) {
            guard let option, let first = option.journey.rides.first else { return nil }
            self.init(way: option.way, leave: City.current.clock(option.journey.leaveAt),
                      ride: String(localized: "\(first.name) from \(first.from)"))
        }
    }

    static let leads = [5, 10, 15, 30]

    var days = [0, 1, 2, 3, 4]     // 0 is Monday, as the server counts
    var workBy = "09:00"
    var homeAt = "17:00"
    /// The addresses it was worked out for.
    var home: PlaceRef?
    var work: PlaceRef?
    var toWork: Leg?
    var toHome: Leg?
    var remind = false
    var leadMinutes = 10

    subscript(direction: Direction) -> Leg? { direction == .work ? toWork : toHome }
    var isPossible: Bool { toWork != nil || toHome != nil }
}

// MARK: - The city's clock and calendar

extension City {
    var calendar: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.locale = .current
        calendar.timeZone = timeZone
        return calendar
    }

    /// "08:12"
    func clock(_ date: Date) -> String {
        let parts = calendar.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }

    func date(at clock: String, on day: Date) -> Date? {
        let parts = clock.split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2 else { return nil }
        return calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: day)
    }

    /// "", "tomorrow" or "Monday", for a time that may not be today.
    func dayName(of date: Date, now: Date = Date()) -> String {
        let ahead = calendar.dateComponents([.day], from: calendar.startOfDay(for: now),
                                            to: calendar.startOfDay(for: date)).day ?? 0
        if ahead == 0 { return "" }
        if ahead == 1 { return String(localized: "tomorrow") }
        return calendar.weekdaySymbols[calendar.component(.weekday, from: date) - 1]
    }
}
