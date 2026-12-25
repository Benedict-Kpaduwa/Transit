import CoreLocation
import SwiftUI
import UserNotifications
import XCTest
@testable import CalgaryTransit

final class CommuteTests: XCTestCase {
    private var city: City { City.first }
    /// Monday 4 January 2027, 06:00 in Calgary.
    private let now = Date(timeIntervalSince1970: 1_799_067_600)

    private func commute(remind: Bool = true) -> Commute {
        let way = CommuteWay(time: "09:00", rides: [.init(fromStop: "A", toStop: "B")], walks: [300, 200])
        var c = Commute()
        c.toWork = .init(way: way, leave: "08:20", ride: "Red Line from Alpha")
        c.toHome = .init(way: way, leave: "17:00", ride: "Red Line from Beta")
        c.remind = remind
        return c
    }

    private func next(leave: Date, extra: [String: Any] = [:]) throws -> NextCommute {
        let t = leave.timeIntervalSince1970
        var json: [String: Any] = [
            "direction": "work", "target": now.timeIntervalSince1970 + 3 * 3600, "outdated": false, "alerts": [],
            "journey": ["leave_at": t, "arrive_at": t + 1800, "late": false, "rides": [[
                "trip_id": "T1", "name": "Red Line", "route_short_name": "201", "line": "Red", "color": "#DC143C",
                "from": "Alpha", "to": "Beta", "departs": t + 300, "arrives": t + 1500, "scheduled": t, "realtime": true,
            ]]],
        ]
        json.merge(extra) { $1 }
        return try JSONDecoder.api.decode(NextCommute.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testRemindersCoverTheComingWorkdays() {
        let found = CommuteReminders.planned(commute(), next: nil, now: now, city: city)
        XCTAssertEqual(found.count, 20)    // ten workdays, there and back
        XCTAssertEqual(city.clock(found[0].at), "08:10")
        XCTAssertEqual(city.clock(found[1].at), "16:50")
        XCTAssertEqual(Set(found.map(\.id)).count, 20)
        XCTAssertTrue(found.allSatisfy { !city.calendar.isDateInWeekend($0.at) })
        XCTAssertTrue(CommuteReminders.planned(commute(remind: false), next: nil, now: now, city: city).isEmpty)
    }

    func testTheNextReminderFollowsTheLiveTimes() throws {
        let leave = now.addingTimeInterval(2 * 3600)
        let found = CommuteReminders.planned(commute(), next: try next(leave: leave), now: now, city: city)
        XCTAssertEqual(found[0].leave, leave)
        XCTAssertTrue(found[0].body.contains("5 min late"), found[0].body)
        XCTAssertEqual(city.clock(found[2].at), "08:10", "Tuesday keeps its usual time")
    }

    func testNoReminderWhenNothingRuns() throws {
        let none = try next(leave: now, extra: ["journey": NSNull()])
        XCTAssertEqual(CommuteReminders.planned(commute(), next: none, now: now, city: city).count, 19)
    }

    func testLeavingBeforeMidnightForAnEarlyShift() {
        var c = commute()
        c.workBy = "00:30"
        c.toHome = nil
        c.toWork = .init(way: c.toWork!.way, leave: "23:50", ride: "")
        let found = CommuteReminders.planned(c, next: nil, now: now, city: city)
        // Tuesday's shift, left for on Monday night.
        XCTAssertEqual(city.calendar.component(.weekday, from: found[0].leave), 2)
        XCTAssertEqual(city.clock(found[0].leave), "23:50")
    }

    /// Through iOS itself, so only once notifications have been allowed.
    func testRemindersAreHandedToIOSAndTakenBack() async throws {
        let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
        try XCTSkipUnless(status == .authorized, "Allow notifications for the app first")
        let prefix = "commute:\(City.current.id):"
        await CommuteReminders.sync(commute(), next: nil)
        let first = await Notifier.pending(prefix: prefix)
        XCTAssertGreaterThanOrEqual(first.count, 18)
        await CommuteReminders.sync(commute(), next: nil)
        let again = await Notifier.pending(prefix: prefix)
        XCTAssertEqual(Set(again), Set(first), "no doubles")
        await CommuteReminders.sync(commute(remind: false), next: nil)
        let none = await Notifier.pending(prefix: prefix)
        XCTAssertTrue(none.isEmpty)
    }

    func testDayNames() {
        XCTAssertEqual(city.dayName(of: now.addingTimeInterval(3600), now: now), "")
        XCTAssertEqual(city.dayName(of: now.addingTimeInterval(20 * 3600), now: now), "tomorrow")
        XCTAssertEqual(city.dayName(of: now.addingTimeInterval(3 * 86400), now: now), "Thursday")
    }

    @MainActor
    func testWhatWasSavedBeforeCommutesStillLoads() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "tests-commute"))
        defaults.removePersistentDomain(forName: "tests-commute")
        let old = #"{"stops":[],"routes":[{"route":"201","name":"Red Line"}],"seenAlerts":[],"stepFree":true}"#
        defaults.set(Data(old.utf8), forKey: City.key("saved"))
        let store = SavedStore(defaults: defaults)
        XCTAssertTrue(store.isWatching("201"))
        XCTAssertNil(store.commute)
        store.commute = commute()
        XCTAssertEqual(SavedStore(defaults: defaults).commute, commute())
    }

    // MARK: Vehicles

    private func train(_ distance: Double, _ lat: Double, _ lng: Double) throws -> Vehicle {
        let json: [String: Any] = ["vehicle_id": "1", "vehicle_type": "CTrain", "line": "Red", "headsign": "Beta",
                                   "next_stop": "Alpha", "shape_id": "S", "shape_distance": distance,
                                   "position": ["latitude": lat, "longitude": lng]]
        return try JSONDecoder.api.decode(Vehicle.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testTrainsKeepToTheTrackRoundABend() throws {
        // North 200 m, then east 200 m.
        let corner = CLLocationCoordinate2D(latitude: 51.0018, longitude: -114)
        let path = try TrackPath([.init(latitude: 51, longitude: -114), corner,
                                  .init(latitude: 51.0018, longitude: -113.99714)], [0, 200, 400])
        var glide = Glide(try train(0, 51, -114), now: now)
        glide.move(to: try train(400, 51.0018, -113.99714), path: path, now: now)
        XCTAssertLessThan(glide.at(now).meters(to: .init(latitude: 51, longitude: -114)), 1)
        XCTAssertLessThan(glide.at(now.addingTimeInterval(7.5)).meters(to: corner), 1, "halfway is the corner")
        XCTAssertLessThan(glide.at(now.addingTimeInterval(60)).meters(to: glide.target), 1)
    }

    func testAFarJumpIsNotGlided() throws {
        var glide = Glide(try train(0, 51, -114), now: now)
        glide.move(to: try train(9000, 51.08, -114), path: nil, now: now)
        XCTAssertEqual(glide.at(now).latitude, 51.08, accuracy: 0.0001)
    }

    func testVehiclesAreDescribedInWords() throws {
        XCTAssertEqual(try train(0, 51, -114).spoken, "Red Line train to Beta, next stop Alpha")
    }

    // MARK: Contrast

    func testTextReadsOnEveryLineColour() {
        for line in City.all.flatMap(\.lines) {
            XCTAssertGreaterThanOrEqual(line.tint.contrast(with: line.tint.ink), 4.5, line.name)
        }
        XCTAssertGreaterThanOrEqual(Color.solid.contrast(with: .white), 4.5)
        XCTAssertGreaterThanOrEqual(Color.solidDanger.contrast(with: .white), 4.5)
        for city in City.all {
            XCTAssertEqual(Set(city.lines.map(\.mark)).count, city.lines.count, "\(city.name)'s lines look alike")
        }
    }

    func testTextColoursReadInLightAndDark() {
        // List rows and the page behind them.
        for (style, backs) in [(UIUserInterfaceStyle.light, ["FFFFFF", "F2F2F7"]), (.dark, ["1C1C1E", "2C2C2E", "000000"])] {
            for (name, color) in [("quiet", Color.quiet), ("good", .good), ("caution", .caution), ("danger", .danger), ("link", .link)] {
                let shown = Color(uiColor: UIColor(color).resolvedColor(with: .init(userInterfaceStyle: style)))
                for back in backs {
                    XCTAssertGreaterThanOrEqual(shown.contrast(with: Color(hex: back)!), 4.5, "\(name) on \(back)")
                }
            }
        }
    }
}
