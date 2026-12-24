import SwiftUI

/// The trip under way: what to do now, and what comes after.
struct GuideView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            if let advice = model.guide.advice {
                Section { AdviceCard(advice: advice).listRowInsets(EdgeInsets()) } footer: {
                    if advice.phase != .arrived, !model.guide.hasLocation {
                        Text("No location right now, so this goes by the clock.")
                    }
                }
                if advice.phase == .problem {
                    Section {
                        Button { model.replan() } label: {
                            Label("Find another way", systemImage: "arrow.triangle.branch")
                                .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .listRowBackground(Color.clear)
                    }
                }
                if let route = model.guide.route, advice.phase != .arrived {
                    Section("Steps") {
                        ForEach(Array(route.segments.enumerated()), id: \.element.id) { index, segment in
                            SegmentRow(segment: segment)
                                .opacity(index < advice.leg ? 0.4 : 1)
                                .listRowBackground(index == advice.leg ? Color.accentColor.opacity(0.12) : nil)
                                .accessibilityAddTraits(index == advice.leg ? .isSelected : [])
                        }
                    }
                }
            }
            Section {
                Button(model.guide.advice?.phase == .arrived ? "Done" : "End trip",
                       role: model.guide.advice?.phase == .arrived ? nil : .destructive) { model.endTrip() }
                    .frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(model.guide.destination?.name ?? "Trip")
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.warning, trigger: model.guide.advice?.urgency) { _, new in new == .now }
    }
}

struct AdviceCard: View {
    let advice: Guidance.Advice

    private var icon: String {
        switch advice.phase {
        case .leave, .walk: "figure.walk"
        case .wait: "clock.fill"
        case .ride: "tram.fill"
        case .arrived: "checkmark.circle.fill"
        case .problem: "exclamationmark.triangle.fill"
        }
    }

    /// Dark enough for white text on every one.
    private var tint: Color {
        if advice.phase == .problem { return Color(hex: "B3261E")! }
        switch advice.urgency {
        case .now: return Color(hex: "9A3B00")!
        case .soon: return Color(hex: "1D4ED8")!
        case .calm: return Color(hex: "27272A")!
        }
    }

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            Image(systemName: icon).font(.title2).frame(width: 32).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(advice.headline).font(.title3.bold())
                Text(advice.detail).font(.subheadline)
                if advice.phase != .arrived, let at = advice.arriveAt {
                    Text("Arrive \(at.formatted(date: .omitted, time: .shortened))\(advice.realtime ? " · Live" : "")")
                        .font(.caption)
                }
            }
            Spacer(minLength: 0)
        }
        .foregroundStyle(.white)
        .padding()
        .background(tint)
        .accessibilityElement(children: .combine)
    }
}
