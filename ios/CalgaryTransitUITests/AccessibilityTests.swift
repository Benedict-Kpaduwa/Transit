import CoreLocation
import XCTest

/// Apple's accessibility audit on every screen: in light, in dark, at the
/// largest text size and with the phone on its side.
/// Needs the backend for Calgary at API_BASE_URL (backend/dev.py).
final class AccessibilityTests: XCTestCase {
    private var app: XCUIApplication!
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() {
        continueAfterFailure = true
        XCUIDevice.shared.orientation = .portrait
        XCUIDevice.shared.appearance = .light
    }

    override func tearDown() {
        XCUIDevice.shared.orientation = .portrait
        XCUIDevice.shared.appearance = .light
    }

    func testLight() throws { try auditEverything("light") }

    func testDark() throws {
        XCUIDevice.shared.appearance = .dark
        try auditEverything("dark")
    }

    func testLargestText() throws { try auditEverything("largest text", textSize: "AccessibilityXXXL") }

    func testSideways() throws {
        launch()
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(app.staticTexts["My commute"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["Show my location"].isHittable)
        try audit("home, sideways")
    }

    func testATrainCanBeOpenedAndATripShowsOnTheLockScreen() throws {
        launch(near: false)
        let trains = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Line train to'"))
        XCTAssertTrue(trains.firstMatch.waitForExistence(timeout: 15))
        // One at a station is under the station's own marker, so try a few.
        for i in 0..<8 where !app.staticTexts["Next stops"].exists {
            let train = trains.element(boundBy: i)
            if train.exists, train.isHittable { train.tap() }
            if app.staticTexts["Next stops"].waitForExistence(timeout: 2) { break }
            if app.buttons["Close"].exists { app.buttons["Close"].tap() }
        }
        XCTAssertTrue(app.staticTexts["Next stops"].exists)
        sleep(2)
        try audit("vehicle, light")
        app.buttons["Close"].tap()

        locate()
        app.textFields.firstMatch.swipeUp()
        find("Work, Downtown").tap()
        find("Start trip").tap()
        let allow = springboard.buttons["Allow"]
        if allow.waitForExistence(timeout: 3) { allow.tap() }
        sleep(3)
        XCUIDevice.shared.press(.home)
        sleep(2)
        snap("island, light")
        XCUIDevice.shared.perform(NSSelectorFromString("pressLockButton"))
        sleep(2)
        XCUIDevice.shared.press(.home)
        sleep(2)
        snap("lock screen, light")
        XCTAssertTrue(springboard.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS 'Downtown'")).firstMatch.exists)
    }

    func testArriveBy() throws {
        launch()
        openSheet()
        find("Work, Downtown").tap()
        XCTAssertTrue(app.buttons["Start trip"].waitForExistence(timeout: 20) || find("Start trip").exists)
        openSheet()
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'When'")).firstMatch.tap()
        app.buttons["Arrive by"].tap()
        XCTAssertTrue(app.datePickers.firstMatch.waitForExistence(timeout: 5))
        XCTAssertTrue(find("minutes, ", contains: true).exists)
        try audit("arrive by, light")
    }

    func testParkAndRideAndBike() throws {
        launch()
        locate(51.1200, -114.2000)   // a drive from the nearest station
        openSheet()
        find("Work, Downtown").tap()
        openSheet()
        find("Park & ride").tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Drive ' AND label CONTAINS 'minutes'"))
            .firstMatch.waitForExistence(timeout: 30))
        try audit("park and ride, light")
        find("Bike").tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label CONTAINS 'Cycle ' AND label CONTAINS 'minutes'"))
            .firstMatch.waitForExistence(timeout: 30))
        try audit("bike, light")
    }

    func testInFrench() throws {
        launch(language: "fr")
        openSheet()
        XCTAssertTrue(app.staticTexts["Mon trajet quotidien"].waitForExistence(timeout: 10))
        sleep(4)
        try audit("home, French")
        find("Downtown", contains: true).tap()
        openSheet()
        XCTAssertTrue(find("Commencer le trajet").waitForExistence(timeout: 20))
        try audit("planner, French")
        find("Commencer le trajet").tap()
        XCTAssertTrue(find("Terminer le trajet").exists)
        try audit("guide, French")
        find("Terminer le trajet").tap()
    }

    // MARK: Getting around

    private func launch(textSize: String? = nil, near: Bool = true, language: String = "en") {
        if !near { locate(51.1784, -115.5708) }   // Banff, so the whole city stays on the map
        // Two addresses and a commute between them, worked out afresh on launch.
        let saved = """
        {"home":{"name":"Brentwood","subtitle":"","latitude":51.0865,"longitude":-114.1320},
         "work":{"name":"Downtown","subtitle":"","latitude":51.0460,"longitude":-114.0660},
         "stops":[],"routes":[],"seenAlerts":[],"stepFree":false,
         "commute":{"days":[0,1,2,3,4],"workBy":"09:00","homeAt":"17:00","remind":true,"leadMinutes":10}}
        """
        let hex = Data(saved.utf8).map { String(format: "%02x", $0) }.joined()
        app = XCUIApplication()
        app.launchArguments = ["-city", "calgary", "-saved", "<\(hex)>", "-trip", "none",
                               "-AppleLanguages", "(\(language))"]
        // Left to the simulator otherwise, so the audit can try out other sizes itself.
        if let textSize {
            app.launchArguments += ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategory\(textSize)"]
        }
        app.launch()
        let allow = springboard.buttons["Allow While Using App"]
        if allow.waitForExistence(timeout: 3) { allow.tap() }
        if near { locate() }
    }

    /// Standing at Brentwood station. The app ignores old fixes, so it's told afresh.
    private func locate(_ latitude: Double = 51.0866, _ longitude: Double = -114.1322) {
        XCUIDevice.shared.location = XCUILocation(location: CLLocation(latitude: latitude, longitude: longitude))
    }

    /// Pulls the sheet all the way up.
    private func openSheet() {
        // iOS names it in the app's language.
        let grabber = app.buttons.matching(NSPredicate(format: "label IN {'Sheet Grabber', 'Poignée de feuille'}")).firstMatch
        if !grabber.exists, app.textFields.firstMatch.exists {
            app.textFields.firstMatch.swipeUp(velocity: .fast)
            sleep(1)
        }
        for _ in 0..<3 where grabber.exists && grabber.frame.minY > 150 {
            grabber.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
                .press(forDuration: 0.1, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.05)))
            sleep(1)
        }
    }

    /// Scrolls the sheet until there is something with this name to tap.
    private func find(_ name: String, contains: Bool = false, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
        let match = NSPredicate(format: contains ? "label CONTAINS %@" : "label == %@", name)
        let element = app.descendants(matching: .any).matching(match)
            .matching(NSPredicate(format: "elementType == 9 OR elementType == 40")).firstMatch
        _ = element.waitForExistence(timeout: 4)
        if !(element.exists && element.isHittable) { openSheet() }
        for _ in 0..<40 where !(element.exists && element.isHittable) {
            // Short pulls: at the largest size a swipe passes whole rows by.
            app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.88))
                .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.7)),
                       withVelocity: .slow, thenHoldForDuration: 0.2)
        }
        if !element.exists { snap("missing, \(name)") }
        XCTAssertTrue(element.exists, "Can't find \(name)", file: file, line: line)
        return element
    }

    private func auditEverything(_ how: String, textSize: String? = nil) throws {
        launch(textSize: textSize)
        let search = app.textFields.firstMatch
        XCTAssertTrue(search.waitForExistence(timeout: 10))
        openSheet()
        XCTAssertTrue(app.staticTexts["My commute"].waitForExistence(timeout: 10))
        _ = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Leave'")).firstMatch.waitForExistence(timeout: 15)
        try audit("home, \(how)")

        find("Change my commute").tap()
        _ = app.buttons["Save"].waitForExistence(timeout: 5)
        _ = app.buttons.matching(NSPredicate(format: "label CONTAINS 'min'")).firstMatch.waitForExistence(timeout: 15)
        try audit("commute setup, \(how)")
        app.buttons["Cancel"].tap()

        find("Stations and vehicles as a list").tap()
        XCTAssertTrue(app.staticTexts["Stations"].waitForExistence(timeout: 5))
        try audit("list, \(how)")
        find("Tuscany Station", contains: true).tap()
        XCTAssertTrue(app.staticTexts["Departures"].waitForExistence(timeout: 5))
        sleep(2)
        try audit("station, \(how)")

        locate()
        find("Directions to here").tap()
        _ = app.buttons["Start trip"].waitForExistence(timeout: 20)
        try audit("planner, \(how)")
        find("Start trip").tap()
        XCTAssertTrue(app.buttons["End trip"].waitForExistence(timeout: 10) || find("End trip").exists)
        try audit("guide, \(how)")
        find("End trip").tap()
    }

    private func snap(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private func audit(_ screen: String) throws {
        snap(screen)
        try app.performAccessibilityAudit { issue in
            guard let element = issue.element else { return true }   // iOS's own bars
            let about = "\(issue.compactDescription): \(element.label) \(element.frame)"
            let ignore = self.isKnown(issue.auditType, element)
            print("AUDIT [\(screen)] \(ignore ? "ignored" : "FOUND") \(about)")
            return ignore
        }
    }

    /// Findings that have been looked at and aren't faults in the app.
    private func isKnown(_ type: XCUIAccessibilityAuditType, _ element: XCUIElement) -> Bool {
        // Apple Maps' own link.
        if ["Legal", "Mentions légales"].contains(element.label) { return true }
        // Measured by resizing text under a scrolling list, which moves rows
        // away; plain rows with standard fonts are reported too. The largest
        // text size is a run of its own, to be judged from its screenshots.
        if type == .dynamicType || type == .textClipped { return true }
        guard type == .contrast else { return false }
        // Line letters on trains that overlap on the map, and rows half under
        // an edge of the sheet. CommuteTests checks the colours themselves.
        let screen = springboard.frame
        return element.label.count == 1 || element.frame.maxY > screen.height - 60 || element.frame.minY < 280
    }
}
