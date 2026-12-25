import SwiftUI

/// The trip under way: what to do now, and what comes after.
struct GuideView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        List {
            if let advice = model.guide.advice {
                Section { AdviceCard(advice: advice).listRowInsets(EdgeInsets()) } footer: {
                    if advice.phase != .arrived, !model.guide.hasLocation {
                        Text("No location right now, so this goes by the clock.").foregroundStyle(.quiet)
                    }
                }
                if advice.phase == .problem {
                    Section {
                        Button { model.replan() } label: {
                            Label("Find another way", systemImage: "arrow.triangle.branch")
                                .frame(maxWidth: .infinity)
                        }
                        .mainButton()
                        .listRowBackground(Color.clear)
                    }
                }
                if let route = model.guide.route, advice.phase != .arrived {
                    Section {
                        ForEach(Array(route.segments.enumerated()), id: \.element.id) { index, segment in
                            SegmentRow(segment: segment, state: index < advice.leg ? .done : index == advice.leg ? .now : nil)
                                .listRowBackground(index == advice.leg ? Color.link.opacity(0.12) : nil)
                        }
                    } header: {
                        SectionTitle("Steps")
                    }
                }
            }
            Section {
                Button(model.guide.advice?.phase == .arrived ? "Done" : "End trip",
                       role: model.guide.advice?.phase == .arrived ? nil : .destructive) { model.endTrip() }
                    .foregroundStyle(model.guide.advice?.phase == .arrived ? Color.link : .danger)
                    .frame(maxWidth: .infinity)
            }
        }
        .navigationTitle(model.guide.destination?.name ?? String(localized: "Trip"))
        .navigationBarTitleDisplayMode(.inline)
        .sensoryFeedback(.warning, trigger: model.guide.advice?.urgency) { _, new in new == .now }
    }
}

struct AdviceCard: View {
    let advice: Guidance.Advice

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
        Reflow(alignment: .top, spacing: 14) {
            Image(systemName: advice.icon).font(.title2).frame(minWidth: 32).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(advice.headline).font(.title3.bold())
                Text(advice.detail).font(.subheadline)
                if advice.phase != .arrived, let at = advice.arriveAt {
                    Text(advice.realtime ? "Arrive \(at.cityTime) · Live" : "Arrive \(at.cityTime)")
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
