import CoreLocation
import SwiftUI
import XCTest
@testable import CalgaryTransit

/// The same trip and the same answers as frontend/e2e/logic.spec.ts.
final class GuidanceTests: XCTestCase {
    private let start = 1_800_000_000.0
    private let origin = (-114.07, 51.0385), alpha = (-114.07, 51.04)
    private let beta = (-114.07, 51.05), gamma = (-114.07, 51.06), work = (-114.07, 51.0615)

    /// The first leg by car, from two kilometres off, parking included.
    private var driving = false
    private let suburb = (-114.07, 51.0225)

    private func route() throws -> TripRoute {
        let board = start + 600
        func place(_ name: String, _ at: (Double, Double), _ stop: String? = nil, _ time: Double? = nil) -> [String: Any] {
            var p: [String: Any] = ["name": name, "coordinates": [at.0, at.1]]
            p["stop_id"] = stop
            p["time"] = time
            return p
        }
        let connection: [String: Any] = ["spare_seconds": 130, "percent": 55, "level": "risky", "next_departure": board + 900]
        let drive: [String: Any] = [
            "type": "drive", "instruction": "Drive to Alpha park and ride", "from": place("Start", suburb),
            "to": place("Alpha park and ride", alpha), "duration": 240, "distance": 2500, "parking_seconds": 240,
            "parking_fee": "some", "departure_time": start + 60, "arrival_time": start + 300,
        ]
        let json: [String: Any] = [
            "segments": [
                driving ? drive : ["type": "walk", "instruction": "Walk to Alpha", "from": place("Start", origin),
                 "to": place("Alpha", alpha, "A"), "duration": 120, "distance": 170,
                 "departure_time": board - 180, "arrival_time": board - 60],
                ["type": "transit", "trip_id": "T1", "vehicle_type": "CTrain", "line": "Red Line", "headsign": "Gamma",
                 "route_id": "201", "connection": connection, "alerts": [["id": "1", "title": "Delays", "description": "Slow."]],
                 "step_free": true, "from": place("Alpha", alpha, "A"), "to": place("Gamma", gamma, "C"),
                 "stops": [place("Alpha", alpha, "A", board), place("Beta", beta, "B", board + 180),
                           place("Gamma", gamma, "C", board + 360)],
                 "num_stops": 2, "duration": 360, "departure_time": board, "arrival_time": board + 360],
                ["type": "walk", "instruction": "Walk to work", "from": place("Gamma", gamma, "C"),
                 "to": place("Work", work), "duration": 120, "distance": 170,
                 "departure_time": board + 360, "arrival_time": board + 480],
            ],
            "disrupted": ["Blue Line"],
            "summary": ["total_duration": 660, "depart_at": board - 180, "arrive_at": board + 480],
        ]
        return try JSONDecoder.api.decode(TripRoute.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private func live(at now: Double, delay: Double = 0, cancelled: Bool = false) throws -> LiveTrip {
        let stops = [("A", 600.0), ("B", 780), ("C", 960)].map { id, offset -> [String: Any] in
            let time = start + offset + delay
            return ["stop_id": id, "name": id, "scheduled": start + offset, "time": time,
                    "passed": time < now, "skipped": false]
        }
        let json: [String: Any] = ["trip_id": "T1", "realtime": true, "cancelled": cancelled, "stops": stops]
        return try JSONDecoder.api.decode(LiveTrip.self, from: JSONSerialization.data(withJSONObject: json))
    }

    private var progress = Guidance.Progress()

    override func setUp() {
        driving = false
        progress = .init()
        progress.startedFrom = CLLocation(latitude: origin.1, longitude: origin.0)
    }

    @discardableResult
    private func at(_ seconds: Double, _ place: (Double, Double)?, delay: Double = 0,
                    cancelled: Bool = false, offline: Bool = false) throws -> Guidance.Advice {
        let s = try situation(seconds, place, delay: delay, cancelled: cancelled, offline: offline)
        for _ in 0..<4 { progress = Guidance.advance(progress, s) }
        return Guidance.describe(progress, s)
    }

    private func situation(_ seconds: Double, _ place: (Double, Double)?, delay: Double = 0,
                           cancelled: Bool = false, offline: Bool = false) throws -> Guidance.Situation {
        let now = start + seconds
        return Guidance.Situation(
            route: try route(),
            live: offline ? [:] : ["T1": try live(at: now, delay: delay, cancelled: cancelled)],
            location: place.map { CLLocation(latitude: $0.1, longitude: $0.0) },
            now: Date(timeIntervalSince1970: now)
        )
    }

    func testWholeTrip() throws {
        XCTAssertEqual(try at(0, origin).headline, "Leave in 7 min")
        XCTAssertEqual(try at(200, origin).urgency, .soon)
        XCTAssertEqual(try at(400, origin).headline, "Leave now")
        XCTAssertEqual(try at(450, (-114.07, 51.0391)).phase, .walk)
        XCTAssertEqual(try at(490, alpha).headline, "Your Red Line train is 1 min away")
        XCTAssertEqual(try at(605, alpha).phase, .wait)
        XCTAssertEqual(try at(660, (-114.07, 51.045)).headline, "Stay on for 2 stops")
        XCTAssertEqual(try at(800, (-114.07, 51.054)).headline, "Get off at the next stop")
        XCTAssertEqual(try at(950, (-114.07, 51.059)).headline, "Get off here: Gamma")
        XCTAssertEqual(try at(970, gamma).phase, .walk)
        XCTAssertEqual(try at(1080, work).phase, .arrived)
    }

    func testDrivingAllowsForParking() throws {
        driving = true
        progress.startedFrom = CLLocation(latitude: suburb.1, longitude: suburb.0)
        // 240 s of road and 240 s of parking before a train at 600 s, and some in hand.
        XCTAssertEqual(try at(-120, suburb).headline, "Leave in 3 min")
        XCTAssertEqual(Guidance.reminders(progress, try situation(-120, suburb)).first { $0.key == "leave-now" }?
            .at.timeIntervalSince1970, start + 60)
        XCTAssertEqual(try at(30, suburb).headline, "Leave now")
        XCTAssertEqual(try at(150, (-114.07, 51.03)).headline, "Drive to Alpha park and ride")
        // Anywhere in the lot counts as there.
        XCTAssertEqual(try at(300, (-114.0715, 51.0405)).phase, .wait)
    }

    func testDrivingTooLateForTheTrain() throws {
        driving = true
        progress.startedFrom = CLLocation(latitude: suburb.1, longitude: suburb.0)
        try at(200, suburb)
        XCTAssertEqual(try at(560, suburb).headline, "You'll probably miss the Red Line train")
    }

    func testWarnings() throws {
        var trip = try route()
        XCTAssertEqual(trip.warnings.map(\.text), ["Disrupted: part of Blue Line isn't running"])
        trip.disrupted = nil
        XCTAssertEqual(trip.warnings.map(\.text), ["Risky change: works about 55% of the time"])
        trip.avoids = ["Red Line"]
        XCTAssertEqual(trip.warnings.first?.text, "Goes around the disruption on Red Line")
    }

    /// Alberta and BC keep one time all year, whatever this phone's own rules say.
    func testFixedClocks() throws {
        let winter = try Date("2026-12-25T18:00:00Z", strategy: .iso8601), before = try Date("2026-01-15T19:30:00Z", strategy: .iso8601)
        func hours(_ id: String, _ date: Date) throws -> Int {
            try XCTUnwrap(City.all.first { $0.id == id }).timeZone(at: date).secondsFromGMT(for: date) / 3600
        }
        XCTAssertEqual(try hours("calgary", winter), -6)
        XCTAssertEqual(try hours("vancouver", winter), -7)
        XCTAssertEqual(try hours("toronto", winter), -5)
        XCTAssertEqual(try hours("calgary", before), -7)
    }

    /// A wrong placeholder in a translation shows nonsense, or crashes.
    func testFrenchKeepsEveryPlaceholder() throws {
        let path = try XCTUnwrap(Bundle.main.path(forResource: "Localizable", ofType: "strings", inDirectory: nil, forLocalization: "fr"))
        let words = try XCTUnwrap(NSDictionary(contentsOfFile: path) as? [String: String])
        XCTAssertGreaterThan(words.count, 200)
        func blanks(_ text: String) -> [String] {
            text.matches(of: /%(?:\d\$)?(@|lld|%)/).map { String($0.output.1) }.sorted()
        }
        for (english, french) in words where english.contains("%") {
            XCTAssertEqual(blanks(french), blanks(english), english)
        }
        for line in City.all.flatMap(\.lines) where line.label.contains("Line") {
            XCTAssertTrue(words[line.label]?.hasPrefix("Ligne ") == true, line.label)
        }
    }

    func testLateTrainMeansLeavingLater() throws {
        XCTAssertEqual(try at(0, origin, delay: 300).headline, "Leave in 12 min")
    }

    func testMissedTrain() throws {
        try at(500, alpha)
        XCTAssertEqual(try at(720, alpha).headline, "The Red Line train has left")
    }

    func testConnectionOutOfReach() throws {
        try at(450, (-114.07, 51.0391))
        XCTAssertEqual(try at(480, (-114.07, 51.02)).headline, "You'll probably miss the Red Line train")
    }

    func testCancelledTrain() throws {
        XCTAssertEqual(try at(0, origin, cancelled: true).headline, "The Red Line train is cancelled")
        XCTAssertTrue(Guidance.reminders(progress, try situation(0, origin, cancelled: true)).isEmpty)
    }

    func testPassedTheStop() throws {
        try at(500, alpha)
        try at(700, (-114.07, 51.048))
        XCTAssertEqual(try at(1010, (-114.07, 51.07)).headline, "You may have passed your stop")
    }

    func testGoesByTheClockWithoutLocation() throws {
        progress = .init()
        for (seconds, phase) in [(0.0, Guidance.Phase.leave), (560, .wait), (700, .ride), (970, .walk), (1200, .arrived)] {
            XCTAssertEqual(try at(seconds, nil).phase, phase, "at \(seconds)")
        }
    }

    func testFallsBackToTheTimetable() throws {
        let advice = try at(490, alpha, offline: true)
        XCTAssertEqual(advice.phase, .wait)
        XCTAssertFalse(advice.realtime)
    }

    func testRemindersFollowTheLiveTimes() throws {
        func offsets(_ delay: Double) throws -> [String: Double] {
            let found = Guidance.reminders(progress, try situation(0, origin, delay: delay))
            return Dictionary(uniqueKeysWithValues: found.map { ($0.key, $0.at.timeIntervalSince1970 - start) })
        }
        XCTAssertEqual(try offsets(0), ["leave-soon": 120, "leave-now": 420, "board-1": 480, "alight-1": 780])
        XCTAssertEqual(try offsets(300), ["leave-soon": 420, "leave-now": 720, "board-1": 780, "alight-1": 1080])
    }

    func testTripSurvivesBeingSaved() throws {
        let original = try route()
        let copy = try JSONDecoder.api.decode(TripRoute.self, from: JSONEncoder().encode(original))
        XCTAssertEqual(copy.segments.map(\.tripId), original.segments.map(\.tripId))
        XCTAssertEqual(copy.segments[1].stops.map(\.time), original.segments[1].stops.map(\.time))
        XCTAssertEqual(copy.segments[1].stops.map(\.stopId), ["A", "B", "C"])
        XCTAssertEqual(copy.segments[1].departureTime, original.segments[1].departureTime)
        XCTAssertEqual(copy.segments[1].stepFree, true)
        XCTAssertEqual(copy.segments[1].connection?.percent, 55)
        XCTAssertEqual(copy.segments[1].connection?.nextDeparture, start + 1500)
        XCTAssertEqual(copy.segments[1].alerts.map(\.title), ["Delays"])
        XCTAssertEqual(copy.disrupted, ["Blue Line"])
        XCTAssertEqual(copy.coordinates.count, original.coordinates.count)
        XCTAssertEqual(copy.summary.arriveAt, original.summary.arriveAt)
    }

    @MainActor
    func testSavedThingsPersistAndAlertsAreToldOnce() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "tests"))
        defaults.removePersistentDomain(forName: "tests")
        let store = SavedStore(defaults: defaults)
        store[.home] = PlaceRef(name: "Home", subtitle: "", coordinate: .init(latitude: 51, longitude: -114))
        store.toggle(StopRef(kind: .station(name: "Alpha", line: "RED"), title: "Alpha", latitude: 51, longitude: -114))
        store.toggle(WatchedRoute(route: "201", name: "Red Line"))
        let again = SavedStore(defaults: defaults)
        XCTAssertEqual(again[.home]?.name, "Home")
        XCTAssertEqual(again.stops, store.stops)
        let alerts = [ServiceAlert(id: "1", title: "Detour", description: nil, routes: ["201"]),
                      ServiceAlert(id: "2", title: "Detour", description: nil, routes: ["7"])]
        XCTAssertEqual(again.takeNew(alerts).map(\.id), ["1"])
        XCTAssertTrue(SavedStore(defaults: defaults).takeNew(alerts).isEmpty)
    }

    func testShareLinksHideTheSendersLocation() throws {
        let to = PlaceRef(name: "Home, sweet & home", subtitle: "", coordinate: .init(latitude: 51.1, longitude: -114.1))
        XCTAssertEqual(WebLink.trip(from: nil, to: to, mode: .walk)?.absoluteString,
                       "https://transit.benedictk.dev/#to=51%2E10000%2C%2D114%2E10000%2CHome%2C%20sweet%20%26%20home&mode=walking")
    }

    func testCities() throws {
        XCTAssertEqual(City.first.id, "calgary")
        for city in City.all {
            XCTAssertTrue(city.contains(city.coordinate), city.name)
            XCTAssertNotNil(TimeZone(identifier: city.timezone), city.name)
            XCTAssertTrue(city.lines.allSatisfy { Color(hex: $0.color) != nil }, city.name)
        }
        XCTAssertEqual(City.first.lines(named: "RED/BLUE").map(\.label), ["Red Line", "Blue Line"])
        XCTAssertTrue(City.first.lines(named: nil).isEmpty)
    }

    func testEachCityKeepsItsOwnThingsAndLinks() throws {
        defer { City.select(City.first) }
        let stop = StopRef(kind: .stop(id: "12"), title: "", latitude: 0, longitude: 0)
        City.select(City.first)
        XCTAssertEqual(City.key("saved"), "saved")
        XCTAssertEqual(WebLink.stop(stop)?.fragment, "stop=12")
        City.select(try XCTUnwrap(City.all.first { $0.id == "toronto" }))
        XCTAssertEqual(City.key("saved"), "saved:toronto")
        XCTAssertEqual(WebLink.stop(stop)?.fragment, "stop=12&city=toronto")
        // Noon in Calgary is two in the afternoon there.
        let noon = Date(timeIntervalSince1970: 1_767_466_800)
        XCTAssertTrue(noon.cityTime.hasPrefix("2:00"), noon.cityTime)
    }
}
