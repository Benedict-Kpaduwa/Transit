import SwiftUI

/// Rounded route label, e.g. "Red" or "72".
struct LineBadge: View {
    let text: String
    let color: Color

    var body: some View {
        Text(text)
            .font(.subheadline.weight(.bold))
            .foregroundStyle(color.ink)
            .padding(.horizontal, 9)
            .fixedSize()
            .padding(.vertical, 3)
            .frame(minWidth: 40, minHeight: 28)
            .background(color, in: RoundedRectangle(cornerRadius: 8))
    }
}

/// A section heading dark enough to read; iOS's own grey isn't.
struct SectionTitle: View {
    let text: LocalizedStringKey
    init(_ text: LocalizedStringKey) { self.text = text }
    var body: some View { Text(text).foregroundStyle(.quiet).accessibilityAddTraits(.isHeader) }
}

/// Side by side, or one above the other when the text is very large.
struct Reflow<Content: View>: View {
    @Environment(\.dynamicTypeSize) private var size
    var alignment: VerticalAlignment = .center
    var spacing: CGFloat = 12
    @ViewBuilder let content: Content

    var body: some View {
        let layout = size.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(alignment: alignment, spacing: spacing))
        layout { content }
    }
}

/// A row that carries on underneath when it runs out of width.
struct Wrap: Layout {
    var spacing: CGFloat = 6

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        place(subviews, width: proposal.width ?? .infinity).size
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (view, frame) in zip(subviews, place(subviews, width: bounds.width).frames) {
            view.place(at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY), proposal: .init(frame.size))
        }
    }

    private func place(_ subviews: Subviews, width: CGFloat) -> (frames: [CGRect], size: CGSize) {
        var rows: [[CGRect]] = [[]]
        var x = 0.0, y = 0.0, height = 0.0, widest = 0.0
        for view in subviews {
            let ideal = view.sizeThatFits(.unspecified)
            let size = ideal.width > width ? view.sizeThatFits(.init(width: width, height: nil)) : ideal
            if x > 0, x + size.width > width {
                rows.append([])
                (x, y, height) = (0, y + height + spacing, 0)
            }
            rows[rows.count - 1].append(CGRect(origin: CGPoint(x: x, y: y), size: size))
            x += size.width + spacing
            height = max(height, size.height)
            widest = max(widest, x - spacing)
        }
        // Centred within each row.
        let frames = rows.flatMap { row -> [CGRect] in
            let tallest = row.map(\.height).max() ?? 0
            return row.map { $0.offsetBy(dx: 0, dy: (tallest - $0.height) / 2) }
        }
        return (frames, CGSize(width: widest, height: y + height))
    }
}

extension View {
    /// The main button of a screen: white on a blue dark enough for it, in both modes.
    func mainButton() -> some View {
        buttonStyle(.borderedProminent).tint(Color.solid).foregroundStyle(.white)
    }
}

struct ArrivalRow: View {
    let arrival: Arrival

    var body: some View {
        Reflow {
            LineBadge(text: arrival.badgeText, color: arrival.badgeColor)
            VStack(alignment: .leading, spacing: 2) {
                Text(arrival.headsign ?? "—")
                    .font(.body)
                    // Wrap rather than cut a long name short.
                    .fixedSize(horizontal: false, vertical: true)
                if arrival.delayMinutes >= 1 {
                    Text("Delayed \(Int(arrival.delayMinutes.rounded())) min")
                        .font(.caption)
                        .foregroundStyle(.caution)
                }
            }
            Spacer(minLength: 0)
            Text(arrival.timeText)
                .font(.body.weight(.semibold))
                .monospacedDigit()
                .foregroundStyle(arrival.minutesAway <= 2 ? Color.good : .primary)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(spoken)
    }

    private var spoken: String {
        let kind = arrival.isCTrain
            ? City.train(on: City.current.lines(named: arrival.line).first?.label ?? arrival.badgeText)
            : City.bus(arrival.badgeText)
        var parts = [arrival.headsign.map { String(localized: "vehicle to", defaultValue: "\(kind) to \($0)") } ?? kind,
                     arrival.minutesAway <= 0 ? String(localized: "now") : String(localized: "in \(arrival.timeText)")]
        if arrival.delayMinutes >= 1 {
            parts.append(String(localized: "delayed \(Int(arrival.delayMinutes.rounded())) minutes"))
        }
        return parts.joined(separator: ", ")
    }
}
