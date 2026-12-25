import Foundation

/// Links that open in the web app, in the format of frontend/src/lib/share-link.ts.
enum WebLink {
    static let base = (Bundle.main.object(forInfoDictionaryKey: "WEB_BASE_URL") as? String)
        ?? "https://transit.benedictk.dev"

    static func stop(_ ref: StopRef) -> URL? {
        switch ref.kind {
        case .stop(let id): link([("stop", id)])
        case .station(let name, _): link([("station", name)])
        }
    }

    /// `from` is nil when it was the sender's own location, which is never shared.
    static func trip(from: PlaceRef?, to: PlaceRef, mode: TravelMode) -> URL? {
        var parts: [(String, String)] = []
        if let from { parts.append(("from", place(from))) }
        parts.append(("to", place(to)))
        switch mode {
        case .transit: break
        case .parkRide: parts.append(("mode", "park-ride"))
        case .bike: parts.append(("mode", "cycling"))
        case .walk: parts.append(("mode", "walking"))
        case .drive: parts.append(("mode", "driving"))
        }
        return link(parts)
    }

    private static func place(_ p: PlaceRef) -> String {
        String(format: "%.5f,%.5f,", locale: Locale(identifier: "en_US_POSIX"), p.latitude, p.longitude) + p.name
    }

    private static func link(_ parts: [(String, String)]) -> URL? {
        // Left out for the original city, as in links from before there were others.
        let city = City.current == City.first ? [] : [("city", City.current.id)]
        let hash = (parts + city)
            .map { "\($0)=\($1.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? "")" }
            .joined(separator: "&")
        return URL(string: "\(base)/#\(hash)")
    }
}
