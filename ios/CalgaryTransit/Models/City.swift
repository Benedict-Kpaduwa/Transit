import CoreLocation
import MapKit
import SwiftUI

/// A city the app covers, from the same cities.json as the backend and the web app.
struct City: Decodable, Identifiable, Hashable {
    struct Line: Decodable, Hashable {
        let name: String     // "Red", as on a badge
        let label: String    // "Red Line", as in a sentence
        let color: String

        var tint: Color { Color(hex: color) ?? .busGrey }
        /// "R", or "1" for "Line 1": tells lines apart on the map without colour.
        var mark: String {
            let words = name.split(separator: " ")
            return String((words.first == "Line" ? words.last : words.first)?.prefix(1) ?? "")
        }
    }

    let id: String
    let name: String
    let region: String
    let timezone: String
    let rail: String         // what people there call their trains
    let lines: [Line]
    private let center: [Double]   // lng, lat
    private let bounds: [Double]   // west, south, east, north

    var coordinate: CLLocationCoordinate2D { .init(latitude: center[1], longitude: center[0]) }
    var timeZone: TimeZone { TimeZone(identifier: timezone) ?? .current }

    var mapRegion: MKCoordinateRegion {
        .init(center: coordinate, span: .init(latitudeDelta: bounds[3] - bounds[1], longitudeDelta: bounds[2] - bounds[0]))
    }

    func contains(_ c: CLLocationCoordinate2D) -> Bool {
        c.longitude > bounds[0] && c.longitude < bounds[2] && c.latitude > bounds[1] && c.latitude < bounds[3]
    }

    /// Lines by name, whatever the capitals; "RED/BLUE" is both.
    func lines(named names: String?) -> [Line] {
        (names ?? "").split(separator: "/").compactMap { name in
            lines.first { $0.name.caseInsensitiveCompare(String(name)) == .orderedSame }
        }
    }

    // MARK: The one on screen

    static let all: [City] = {
        guard let url = Bundle.main.url(forResource: "cities", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let found = try? JSONDecoder().decode([City].self, from: data), !found.isEmpty
        else { fatalError("cities.json is missing from the app") }
        return found
    }()

    /// Links, saved things and addresses from before there were others are this one's.
    static var first: City { all[0] }

    private(set) static var current: City = {
        let chosen = UserDefaults.standard.string(forKey: "city")
        return all.first { $0.id == chosen }
            // A first launch: a city that keeps the same time is a good guess.
            ?? running.first { $0.timezone == TimeZone.current.identifier }
            ?? first
    }()

    static func select(_ city: City) {
        UserDefaults.standard.set(city.id, forKey: "city")
        current = city
    }

    /// The cities the server runs, as last heard.
    static var running: [City] {
        let ids = UserDefaults.standard.stringArray(forKey: "cities") ?? [first.id]
        return all.filter { ids.contains($0.id) }
    }

    static func remember(running ids: [String]) {
        if all.contains(where: { ids.contains($0.id) }) { UserDefaults.standard.set(ids, forKey: "cities") }
    }

    /// Where this city's things are kept on the phone.
    static func key(_ name: String) -> String { current == first ? name : "\(name):\(current.id)" }
}

extension Date {
    /// The time on the city's clocks, which may not be the phone's.
    var cityTime: String {
        var style = Date.FormatStyle(date: .omitted, time: .shortened)
        style.timeZone = City.current.timeZone
        return formatted(style)
    }
}
