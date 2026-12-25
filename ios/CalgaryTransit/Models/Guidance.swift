import CoreLocation
import Foundation

/// Works out what a rider should do next. The Swift twin of
/// frontend/src/lib/guidance.ts: no clocks, network or UI in here, so the same
/// inputs always give the same answer. Change both together.
enum Guidance {
    private static let atStop = 60.0          // metres
    /// A car park is large, and so is the way in from the road.
    private static let atParking = 200.0
    private static let leftStop = 150.0
    private static let setOffDistance = 50.0
    private static let walkSpeed = 1.25       // metres a second
    /// Slack between reaching the stop and the bus leaving.
    private static let buffer = 60.0
    /// A vehicle is gone this long after it was due out.
    private static let gone = 45.0
    /// Streets aren't straight lines.
    private static let detour = 1.3

    /// What can't be worked out from the present moment alone.
    struct Progress: Codable, Equatable {
        var leg = 0
        /// They have left the start point.
        var setOff = false
        /// They are on the vehicle of the current leg.
        var aboard = false
        var startLatitude: Double?
        var startLongitude: Double?

        var startedFrom: CLLocation? {
            get {
                guard let startLatitude, let startLongitude else { return nil }
                return CLLocation(latitude: startLatitude, longitude: startLongitude)
            }
            set {
                startLatitude = newValue?.coordinate.latitude
                startLongitude = newValue?.coordinate.longitude
            }
        }
    }

    struct Situation {
        let route: TripRoute
        /// Live status by trip id; missing means the published times stand.
        var live: [String: LiveTrip] = [:]
        var location: CLLocation?
        var now: Date
    }

    enum Phase { case leave, walk, wait, ride, arrived, problem }
    enum Urgency { case calm, soon, now }

    struct Advice: Equatable {
        var phase: Phase
        var headline: String
        var detail: String
        var urgency: Urgency
        var leg: Int
        var arriveAt: Date?
        var realtime = false
        // The lock screen counts down by itself, so it needs the time rather
        // than the minutes left: "Red Line train leaves in" and `due`.
        var due: Date?
        var label: String?
        var labelDetail: String?
    }

    struct RideTimes {
        var boardAt: Date
        var alightAt: Date
        /// When the stop before theirs is reached: time to get ready.
        var lastCallAt: Date
        var boarded: Bool       // the vehicle has left the boarding stop
        var alighted: Bool      // ...and the one they get off at
        var stopsLeft: Int
        var nextStop: String?
        var cancelled: Bool
        var realtime: Bool
    }

    static func vehicleName(_ ride: TripSegment) -> String {
        if ride.isCTrain { return City.train(on: ride.line) }
        if let line = ride.line { return String(localized: "\(line) bus") }
        return City.bus(ride.routeShortName)
    }

    // MARK: Times

    /// When a ride really starts and ends, from the live trip when there is one.
    static func rideTimes(_ ride: TripSegment, _ s: Situation) -> RideTimes {
        let live = ride.tripId.flatMap { s.live[$0] }
        let boardAt = ride.departureTime ?? .distantPast
        let alightAt = ride.arrivalTime ?? boardAt

        if let live {
            // Loop routes visit a stop twice: take the visit closest to the plan.
            let from = live.stops.indices
                .filter { live.stops[$0].stopId == ride.from?.stopId }
                .min { abs(live.stops[$0].scheduled.timeIntervalSince(boardAt))
                    < abs(live.stops[$1].scheduled.timeIntervalSince(boardAt)) }
            let to = from.flatMap { from in
                live.stops.indices.first { $0 > from && live.stops[$0].stopId == ride.to?.stopId }
            }
            if let from, let to {
                let ahead = live.stops[(from + 1)...to].filter { !$0.passed }
                return RideTimes(
                    boardAt: live.stops[from].time, alightAt: live.stops[to].time,
                    lastCallAt: live.stops[to - 1].time,
                    boarded: live.stops[from].passed, alighted: live.stops[to].passed,
                    stopsLeft: ahead.count, nextStop: ahead.first?.name,
                    cancelled: live.cancelled || live.stops[from].skipped, realtime: live.realtime
                )
            }
        }
        let ahead = ride.stops.dropFirst().filter { ($0.time ?? alightAt) > s.now }
        return RideTimes(
            boardAt: boardAt, alightAt: alightAt,
            lastCallAt: ride.stops.dropLast().last?.time ?? boardAt,
            boarded: s.now > boardAt + gone, alighted: s.now > alightAt + gone,
            stopsLeft: ahead.count, nextStop: ahead.first?.name,
            cancelled: live?.cancelled ?? false, realtime: false
        )
    }

    /// When they have to leave the start point to catch the first ride.
    static func leaveAt(_ progress: Progress, _ s: Situation) -> Date? {
        let segments = s.route.segments
        guard progress.leg == 0, let first = segments.first, !first.isRide else { return nil }
        guard let ride = segments.firstIndex(where: \.isRide) else { return first.departureTime }
        let before = segments[..<ride].reduce(0) { $0 + $1.travelTime }
        return rideTimes(segments[ride], s).boardAt - before - buffer
    }

    private static func distance(_ location: CLLocation?, _ place: TripPlace?) -> Double? {
        guard let location, let c = place?.coordinate else { return nil }
        return location.distance(from: CLLocation(latitude: c.latitude, longitude: c.longitude))
    }

    /// How much of a walk, drive or bike ride is left, `left` metres away as the crow flies.
    private static func timeLeft(_ segment: TripSegment, _ left: Double) -> Double {
        if segment.isWalk { return left * detour / walkSpeed }
        let share = min(1, left * detour / max(1, segment.distance ?? 1))
        return share * segment.duration + (segment.parkingSeconds ?? 0)
    }

    private static func isClose(_ segment: TripSegment, _ meters: Double) -> Bool {
        meters < (segment.isWalk ? atStop : atParking)
    }

    // MARK: Moving on

    /// Move on to the next leg when this one is finished.
    static func advance(_ progress: Progress, _ s: Situation) -> Progress {
        let segments = s.route.segments
        guard segments.indices.contains(progress.leg) else { return progress }
        let segment = segments[progress.leg]
        var next = progress
        next.leg += 1
        next.aboard = false
        let toEnd = distance(s.location, segment.to)

        if !segment.isRide {
            if !progress.setOff {
                var off = progress
                off.setOff = true
                if let toEnd, isClose(segment, toEnd) {
                    next.setOff = true
                    return next
                }
                let moved = s.location.flatMap { here in
                    progress.startedFrom.map { here.distance(from: $0) > setOffDistance }
                } ?? false
                let due = leaveAt(progress, s).map { s.now >= $0 } ?? true
                return moved || due ? off : progress
            }
            if let toEnd { return isClose(segment, toEnd) ? next : progress }
            // Without a location, go by the clock.
            if segments.count > next.leg, segments[next.leg].isRide {
                return s.now >= rideTimes(segments[next.leg], s).boardAt - buffer ? next : progress
            }
            return s.now >= (segment.arrivalTime ?? .distantPast) ? next : progress
        }

        let times = rideTimes(segment, s)
        if !progress.aboard {
            guard times.boarded, !times.cancelled else { return progress }
            // Still standing at the stop after it has left: they missed it.
            if let away = distance(s.location, segment.from), away <= leftStop { return progress }
            var on = progress
            on.aboard = true
            on.setOff = true
            return on
        }
        guard let toEnd else { return times.alighted ? next : progress }
        return toEnd < atStop && s.now > times.alightAt - 90 ? next : progress
    }

    // MARK: Saying it

    static func describe(_ progress: Progress, _ s: Situation) -> Advice {
        let segments = s.route.segments
        guard segments.indices.contains(progress.leg) else {
            return Advice(phase: .arrived, headline: String(localized: "You've arrived"), detail: segments.last?.to?.name ?? "",
                          urgency: .calm, leg: segments.count, arriveAt: s.route.summary.arriveAt)
        }
        let segment = segments[progress.leg]
        var advice = Advice(phase: .walk, headline: "", detail: "", urgency: .calm,
                            leg: progress.leg, arriveAt: arrival(progress, s))

        if let problem = brokenConnection(progress, s) {
            advice.phase = .problem
            advice.headline = problem
            advice.detail = String(localized: "Look for another way from where you are.")
            advice.urgency = .now
            advice.realtime = true
            return advice
        }

        if !segment.isRide {
            // The one they are on their way to, even if a walk from the car comes first.
            let ride = segments[(progress.leg + 1)...].first(where: \.isRide)
            let times = ride.map { rideTimes($0, s) }
            if let ride, let times {
                advice.detail = String(localized: "\(sentence(vehicleName(ride))) leaves \(inMinutes(times.boardAt.timeIntervalSince(s.now))), at \(clock(times.boardAt))")
                advice.realtime = times.realtime
            } else if let at = advice.arriveAt {
                advice.detail = String(localized: "Arrive at \(clock(at))")
            }
            if !progress.setOff {
                advice.phase = .leave
                let wait = leaveAt(progress, s)?.timeIntervalSince(s.now) ?? 0
                if wait >= 60 {
                    advice.headline = String(localized: "Leave in \(length(wait))")
                    advice.label = String(localized: "Leave in")
                    advice.due = leaveAt(progress, s)
                    advice.urgency = wait < 360 ? .soon : .calm
                } else {
                    advice.headline = String(localized: "Leave now")
                    advice.urgency = .now
                }
                return advice
            }
            advice.headline = segment.instruction ?? segment.kind
            if let ride, let times {
                if times.boardAt.timeIntervalSince(s.now) < 180 { advice.urgency = .soon }
                advice.label = String(localized: "\(sentence(vehicleName(ride))) leaves in")
                advice.labelDetail = advice.headline
                advice.due = times.boardAt
            }
            return advice
        }

        let times = rideTimes(segment, s)
        advice.realtime = times.realtime
        if !progress.aboard {
            let away = times.boardAt.timeIntervalSince(s.now)
            advice.phase = .wait
            advice.headline = away < 60
                ? String(localized: "Your \(vehicleName(segment)) is arriving")
                : String(localized: "Your \(vehicleName(segment)) is \(Int(away / 60)) min away")
            let stop = segment.from?.name ?? String(localized: "the stop")
            advice.detail = segment.headsign.map { String(localized: "Board at \(stop), towards \($0)") }
                ?? String(localized: "Board at \(stop)")
            advice.urgency = away < 150 ? .now : .calm
            if away >= 60 {
                advice.label = String(localized: "\(sentence(vehicleName(segment))) arrives in")
                advice.due = times.boardAt
            }
            return advice
        }

        let toEnd = distance(s.location, segment.to)
        let off = segment.to?.name ?? String(localized: "your stop")
        if times.alighted, let toEnd, toEnd > 400 {
            advice.phase = .problem
            advice.headline = String(localized: "You may have passed your stop")
            advice.detail = String(localized: "You were to get off at \(off).")
            advice.urgency = .now
            return advice
        }
        let left = times.alightAt.timeIntervalSince(s.now)
        advice.phase = .ride
        if times.stopsLeft <= 1 {
            advice.urgency = .now
            if left < 45 || (toEnd ?? .infinity) < 200 {
                advice.headline = String(localized: "Get off here: \(off)")
                advice.detail = String(localized: "Arriving \(inMinutes(left))")
            } else {
                advice.headline = String(localized: "Get off at the next stop")
                advice.detail = "\(off), \(inMinutes(left))"
            }
        } else {
            advice.urgency = times.stopsLeft == 2 ? .soon : .calm
            advice.headline = String(localized: "Stay on for \(times.stopsLeft) stops")
            let next = times.nextStop.map { ". " + String(localized: "Next: \($0)") } ?? ""
            advice.detail = String(localized: "Get off at \(off), \(clock(times.alightAt))") + next
            advice.label = String(localized: "Get off at \(off) in")
            advice.labelDetail = String(localized: "\(times.stopsLeft) stops") + next
            advice.due = times.alightAt
        }
        return advice
    }

    /// The next ride that can no longer be caught, if any.
    private static func brokenConnection(_ progress: Progress, _ s: Situation) -> String? {
        let segments = s.route.segments
        let current = segments[progress.leg]
        var ready = s.now
        var i = progress.leg
        if current.isRide {
            let times = rideTimes(current, s)
            if progress.aboard {
                ready = max(s.now, times.alightAt)
            } else {
                if times.cancelled { return String(localized: "The \(vehicleName(current)) is cancelled") }
                // Give someone who has just stepped on time to move away from the stop.
                if times.boarded, s.now > times.boardAt + 90 { return String(localized: "The \(vehicleName(current)) has left") }
                ready = times.alightAt
            }
            i += 1
        }
        while i < segments.count {
            let segment = segments[i]
            if !segment.isRide {
                if i > progress.leg {
                    ready += segment.travelTime
                } else if progress.setOff, let left = distance(s.location, segment.to) {
                    ready += timeLeft(segment, left)
                }
                // With no idea where they are, a walk in progress is assumed on schedule.
            } else {
                let times = rideTimes(segment, s)
                if times.cancelled { return String(localized: "The \(vehicleName(segment)) is cancelled") }
                if times.boarded || ready > times.boardAt + gone {
                    return i == progress.leg + 1 && times.boarded
                        ? String(localized: "The \(vehicleName(segment)) has left")
                        : String(localized: "You'll probably miss the \(vehicleName(segment))")
                }
                ready = times.alightAt
            }
            i += 1
        }
        return nil
    }

    /// When they'll get there if everything runs as it is running now.
    private static func arrival(_ progress: Progress, _ s: Situation) -> Date? {
        let segments = s.route.segments
        if let last = segments.indices.last(where: { $0 >= progress.leg && segments[$0].isRide }) {
            let after = segments[(last + 1)...].reduce(0) { $0 + $1.travelTime }
            return rideTimes(segments[last], s).alightAt + after
        }
        guard let last = segments.last, let left = distance(s.location, last.to) else { return s.route.summary.arriveAt }
        return s.now + timeLeft(last, left)
    }

    // MARK: Reminders

    struct Reminder: Equatable {
        let key: String
        let at: Date
        let title: String
        let body: String
    }

    /// What to tell them later, handed to iOS now so that it arrives on time
    /// even if the app has been suspended.
    static func reminders(_ progress: Progress, _ s: Situation) -> [Reminder] {
        let segments = s.route.segments
        guard segments.indices.contains(progress.leg), brokenConnection(progress, s) == nil else { return [] }
        var found: [Reminder] = []
        if !progress.setOff, let leave = leaveAt(progress, s) {
            var body = String(localized: "Time to go.")
            if let ride = segments.first(where: \.isRide) {
                body = String(localized: "\(sentence(vehicleName(ride))) leaves at \(clock(rideTimes(ride, s).boardAt))")
            }
            found.append(Reminder(key: "leave-soon", at: leave - 300, title: String(localized: "Leave in 5 minutes"), body: body))
            found.append(Reminder(key: "leave-now", at: leave, title: String(localized: "Leave now"), body: body))
        }
        for i in progress.leg..<segments.count where segments[i].isRide {
            let ride = segments[i]
            let times = rideTimes(ride, s)
            if i > progress.leg || !progress.aboard {
                found.append(Reminder(
                    key: "board-\(i)", at: times.boardAt - 120,
                    title: String(localized: "Your \(vehicleName(ride)) is 2 minutes away"),
                    body: String(localized: "Board at \(ride.from?.name ?? String(localized: "the stop"))")
                ))
            }
            found.append(Reminder(
                key: "alight-\(i)", at: max(times.lastCallAt, times.boardAt + 20),
                title: String(localized: "Get off at the next stop"), body: ride.to?.name ?? ""
            ))
        }
        return found.filter { $0.at > s.now }
    }

    // MARK: Words

    private static func sentence(_ text: String) -> String { text.prefix(1).uppercased() + text.dropFirst() }
    private static func clock(_ date: Date) -> String { date.cityTime }
    private static func length(_ seconds: TimeInterval) -> String {
        Arrival.format(minutes: max(1, Int(seconds / 60)))
    }
    private static func inMinutes(_ seconds: TimeInterval) -> String {
        seconds < 60 ? String(localized: "now") : String(localized: "in \(length(seconds))")
    }
}

extension Guidance.Advice {
    var icon: String {
        switch phase {
        case .leave, .walk: "figure.walk"
        case .wait: "clock.fill"
        case .ride: "tram.fill"
        case .arrived: "checkmark.circle.fill"
        case .problem: "exclamationmark.triangle.fill"
        }
    }
}
