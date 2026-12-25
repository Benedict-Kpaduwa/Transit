import SwiftUI

/// When to leave for work or home, and on what.
struct CommuteSection: View {
    @Environment(AppModel.self) private var model
    @Binding var editing: Bool

    var body: some View {
        Section {
            if let commute = model.saved.commute {
                CommuteCard(commute: commute)
                if let next = model.commute.next { problems(next) }
                Reminders(commute: commute)
                Button("Change my commute") { editing = true }
            } else {
                Button { editing = true } label: {
                    HStack(spacing: 12) {
                        Image(systemName: "briefcase.fill").foregroundStyle(.tint).frame(minWidth: 24).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Set up my commute").foregroundStyle(Color.primary)
                            Text("See when to leave for work and home, and get told in time")
                                .font(.caption).foregroundStyle(.quiet)
                        }
                    }
                }
            }
        } header: {
            SectionTitle("My commute")
        }
    }

    @ViewBuilder private func problems(_ next: NextCommute) -> some View {
        if let gone = next.cancelled {
            Label("The \(gone.scheduled.cityTime) \(gone.name) is cancelled", systemImage: "xmark.octagon.fill")
                .foregroundStyle(.danger)
        }
        ForEach(next.alerts) { alert in
            DisclosureGroup {
                Text(alert.description ?? String(localized: "No details given.")).font(.subheadline)
            } label: {
                Label("\(alert.routes.first ?? String(localized: "Alert")): \(alert.title)", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.caution)
            }
        }
    }
}

private struct CommuteCard: View {
    @Environment(AppModel.self) private var model
    let commute: Commute

    private var next: NextCommute? { model.commute.next }

    private var title: String {
        let day = (next?.journey?.leaveAt).map { model.city.dayName(of: $0) } ?? ""
        return (next?.direction == .home ? String(localized: "Home") : String(localized: "To work")) + (day.isEmpty ? "" : ", \(day)")
    }

    private var emptyText: String {
        if !commute.isPossible { return String(localized: "No useful bus or train for these places.") }
        if model.commute.failed { return String(localized: "Couldn't check your commute. Trying again.") }
        return next == nil || next?.outdated == true ? String(localized: "Checking…") : String(localized: "Nothing is running for this trip.")
    }

    var body: some View {
        if let journey = next?.journey, let first = journey.rides.first {
            Button { model.openCommute() } label: {
                VStack(alignment: .leading, spacing: 6) {
                    Text(title).font(.subheadline).foregroundStyle(.quiet)
                    Text(journey.leaveAt.timeIntervalSinceNow < 60 ? "Leave now" : "Leave by \(journey.leaveAt.cityTime)")
                        .font(.title2.bold())
                    Wrap {
                        ForEach(Array(journey.rides.enumerated()), id: \.offset) { _, ride in
                            LineBadge(text: ride.badgeText, color: Color(hex: ride.color) ?? .busGrey)
                                .accessibilityLabel(ride.name)
                        }
                    }
                    Text("\(first.departs.cityTime) from \(first.from)").font(.subheadline)
                    if first.realtime {
                        Text(first.minutesLate >= 2 ? "\(first.minutesLate) min late" : "On time")
                            .font(.subheadline).foregroundStyle(first.minutesLate >= 2 ? Color.caution : .good)
                    }
                    Text(journey.late ? "Arrive \(journey.arriveAt.cityTime), later than you wanted" : "Arrive \(journey.arriveAt.cityTime)")
                        .font(.subheadline).foregroundStyle(journey.late ? Color.danger : .quiet)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint("Shows the trip")
        } else {
            Text(emptyText).foregroundStyle(.quiet)
        }
    }
}

private struct Reminders: View {
    @Environment(AppModel.self) private var model
    let commute: Commute
    @State private var blocked = false

    var body: some View {
        Toggle("Tell me when to leave", isOn: Binding(
            get: { commute.remind },
            set: { on in
                model.saved.commute?.remind = on
                guard on else { blocked = false; return }
                Task {
                    await Notifier.askPermission()
                    blocked = await Notifier.isBlocked()
                    if blocked { model.saved.commute?.remind = false } else { await model.commute.refresh() }
                }
            }
        ))
        if commute.remind {
            Picker("How long before", selection: Binding(
                get: { commute.leadMinutes },
                set: { model.saved.commute?.leadMinutes = $0 }
            )) {
                ForEach(Commute.leads, id: \.self) { Text("\($0) min").tag($0) }
            }
            .tint(Color.quiet)
            Text("Your phone sets these itself, at the usual times. They follow delays when the app is open, or when iOS lets it check.")
                .font(.caption).foregroundStyle(.quiet)
        }
        if blocked {
            Text("Notifications are off for this app. Turn them on in Settings, under Notifications.")
                .font(.subheadline).foregroundStyle(.danger)
        }
    }
}

// MARK: - Setting it up

struct CommuteSetup: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric private var dayWidth = 44.0

    @State private var draft = Commute()
    @State private var options: [Commute.Direction: [CommuteOption]] = [:]
    @State private var chosen: [Commute.Direction: Int] = [:]
    @State private var loading = false
    @State private var failed = false
    @State private var attempt = 0

    /// What the answers depend on.
    private struct Question: Hashable {
        let home: PlaceRef, work: PlaceRef, days: [Int], workBy: String, homeAt: String, attempt: Int
    }

    private var question: Question? {
        guard let home = model.saved[.home], let work = model.saved[.work], !draft.days.isEmpty else { return nil }
        return Question(home: home, work: work, days: draft.days, workBy: draft.workBy, homeAt: draft.homeAt, attempt: attempt)
    }

    var body: some View {
        Form {
            Section {
                ForEach(SavedStore.Spot.allCases) { spot in
                    NavigationLink {
                        PlaceChoice(spot: spot)
                    } label: {
                        Reflow {
                            Label(spot.name, systemImage: spot.icon)
                            Spacer(minLength: 0)
                            Text(model.saved[spot]?.name ?? String(localized: "Choose")).foregroundStyle(.quiet)
                        }
                    }
                }
            } footer: {
                Text("Kept on this phone, and sent to the server only to work out how to get there.")
                    .foregroundStyle(.quiet)
            }

            Section {
                days
                time("Be at work by", $draft.workBy)
                time("Leave work at", $draft.homeAt)
            } header: {
                SectionTitle("Days and times")
            }

            if question != nil {
                choices("To work", .work)
                choices("Back home", .home)
            }

            if model.saved.commute != nil {
                Section {
                    Button("Remove my commute", role: .destructive) {
                        model.saved.commute = nil
                        dismiss()
                    }
                    .foregroundStyle(.danger)
                }
            }
        }
        .navigationTitle("My commute")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save", action: save)
                    .disabled(loading || question == nil || options.values.allSatisfy(\.isEmpty))
            }
        }
        .onAppear { if let saved = model.saved.commute, options.isEmpty { draft = saved } }
        .task(id: question) { await ask() }
    }

    private var days: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: dayWidth), spacing: 4)], spacing: 8) {
            ForEach(0..<7, id: \.self) { day in
                let on = draft.days.contains(day)
                let symbols = model.city.calendar
                Button {
                    draft.days = on ? draft.days.filter { $0 != day } : (draft.days + [day]).sorted()
                } label: {
                    Text(symbols.shortWeekdaySymbols[(day + 1) % 7].prefix(2))
                        .font(.body.weight(on ? .bold : .regular))
                        .underline(on)
                        .foregroundStyle(on ? Color.white : .primary)
                        .frame(width: dayWidth, height: dayWidth)
                        .background(on ? Color.solid : Color.busGrey.opacity(0.2), in: Circle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(symbols.weekdaySymbols[(day + 1) % 7])
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }

    private func time(_ label: LocalizedStringKey, _ clock: Binding<String>) -> some View {
        DatePicker(label, selection: Binding(
            get: { model.city.date(at: clock.wrappedValue, on: Date()) ?? Date() },
            set: { clock.wrappedValue = model.city.clock($0) }
        ), displayedComponents: .hourAndMinute)
        .environment(\.timeZone, model.city.timeZone)
    }

    private func choices(_ title: LocalizedStringKey, _ direction: Commute.Direction) -> some View {
        Section {
            if loading {
                ProgressView("Working it out…")
            } else if failed {
                Text("Couldn't work this out.").foregroundStyle(.danger)
                Button("Try again") { attempt += 1 }
            } else if let found = options[direction] {
                if found.isEmpty { Text("No useful bus or train. Walking may be quicker.").foregroundStyle(.quiet) }
                ForEach(Array(found.enumerated()), id: \.offset) { index, option in
                    let on = index == chosen[direction, default: 0]
                    Button { chosen[direction] = index } label: { OptionRow(journey: option.journey, on: on) }
                        .buttonStyle(.plain)
                        .accessibilityElement(children: .combine)
                        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                }
            }
        } header: {
            SectionTitle(title)
        }
    }

    private func ask() async {
        guard let question else { return }
        loading = true
        failed = false
        // They may still be turning the wheel.
        try? await Task.sleep(for: .milliseconds(400))
        guard !Task.isCancelled else { return }
        do {
            async let there = model.api.commuteOptions(.work, from: question.home, to: question.work,
                                                       days: question.days, time: question.workBy)
            async let back = model.api.commuteOptions(.home, from: question.work, to: question.home,
                                                      days: question.days, time: question.homeAt)
            let found = [Commute.Direction.work: try await there, .home: try await back]
            guard !Task.isCancelled else { return }
            options = found
            // Start from the way they had.
            chosen = [:]
            for (direction, choices) in found {
                chosen[direction] = choices.firstIndex { $0.way.rides == draft[direction]?.way.rides } ?? 0
            }
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
            options = [:]
        }
        loading = false
    }

    private func save() {
        guard let question else { return }
        func leg(_ direction: Commute.Direction) -> Commute.Leg? {
            let found = options[direction] ?? []
            let index = chosen[direction, default: 0]
            return Commute.Leg(found.indices.contains(index) ? found[index] : nil)
        }
        draft.home = question.home
        draft.work = question.work
        draft.toWork = leg(.work)
        draft.toHome = leg(.home)
        model.saved.commute = draft
        dismiss()
    }
}

private struct OptionRow: View {
    let journey: CommuteJourney
    let on: Bool

    var body: some View {
        Reflow {
            Image(systemName: on ? "checkmark.circle.fill" : "circle").font(.title3)
                .foregroundStyle(on ? Color.link : .quiet).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Wrap {
                    ForEach(Array(journey.rides.enumerated()), id: \.offset) { _, ride in
                        LineBadge(text: ride.badgeText, color: Color(hex: ride.color) ?? .busGrey)
                            .accessibilityLabel(ride.name)
                    }
                }
                Text("from \(journey.rides.first?.from ?? "")").font(.caption).foregroundStyle(.quiet)
            }
            Spacer(minLength: 0)
            VStack(alignment: .leading, spacing: 2) {
                Text("Leave \(journey.leaveAt.cityTime)")
                Text("\(journey.minutes) min").font(.caption).foregroundStyle(.quiet)
            }
        }
        .contentShape(Rectangle())
    }
}

private struct PlaceChoice: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let spot: SavedStore.Spot

    var body: some View {
        PlacePicker(title: spot.name, allowCurrentLocation: false) { place in
            model.saved[spot] = place
            dismiss()
        }
    }
}
