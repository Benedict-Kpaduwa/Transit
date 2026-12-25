import SwiftUI
import UIKit

extension Color {
    /// Accepts "DA291C" or "#DA291C".
    init?(hex: String?) {
        guard var s = hex?.trimmingCharacters(in: .whitespaces), !s.isEmpty else { return nil }
        if s.hasPrefix("#") { s.removeFirst() }
        guard s.count == 6, let v = UInt32(s, radix: 16) else { return nil }
        self.init(
            red: Double((v >> 16) & 0xFF) / 255,
            green: Double((v >> 8) & 0xFF) / 255,
            blue: Double(v & 0xFF) / 255
        )
    }

    static let busGrey = Color(hex: "5B6770")!

    // Every pair below reads at 4.5:1 or better on the app's backgrounds, light
    // and dark (WCAG 2.1 AA). iOS's own secondary grey, orange and green don't.
    static let quiet = Color(light: "52525B", dark: "B4B4BD")
    static let good = Color(light: "166534", dark: "4ADE80")
    static let caution = Color(light: "92400E", dark: "FBBF24")
    static let danger = Color(light: "B3261E", dark: "FF9A90")
    /// Buttons and links.
    static let link = Color(light: "1D4ED8", dark: "8AB4FF")
    /// Behind white text, in light and dark alike.
    static let solid = Color(hex: "1D4ED8")!
    static let solidDanger = Color(hex: "B3261E")!

    private init(light: String, dark: String) {
        self.init(uiColor: UIColor { UIColor(Color(hex: $0.userInterfaceStyle == .dark ? dark : light)!) })
    }

    /// Black or white, whichever reads better on this colour: always 4.5:1 or more.
    var ink: Color { luminance > 0.179 ? .black : .white }

    /// Relative luminance, as WCAG defines it.
    var luminance: Double {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(self).getRed(&r, green: &g, blue: &b, alpha: &a)
        func linear(_ c: CGFloat) -> Double {
            let c = min(1, max(0, Double(c)))
            return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    }

    func contrast(with other: Color) -> Double {
        let (a, b) = (luminance, other.luminance)
        return (max(a, b) + 0.05) / (min(a, b) + 0.05)
    }
}

extension ShapeStyle where Self == Color {
    static var quiet: Color { Color.quiet }
    static var good: Color { Color.good }
    static var caution: Color { Color.caution }
    static var danger: Color { Color.danger }
}
