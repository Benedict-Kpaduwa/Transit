import SwiftUI
import MapKit

struct TransitMapView: View {
    @Environment(AppModel.self) private var model
    /// How much of the bottom is under the sheet.
    let covered: CGFloat

    var body: some View {
        @Bindable var model = model

        Map(position: $model.camera) {
            UserAnnotation()

            // Train tracks
            ForEach(model.tracks) { track in
                MapPolyline(coordinates: track.coordinates)
                    .stroke(track.color.opacity(model.hasRouteOnMap ? 0.35 : 0.9), lineWidth: 4)
            }

            ForEach(model.stations) { station in
                Annotation(station.name, coordinate: station.coordinate, anchor: .center) {
                    Button { model.open(station) } label: {
                        StationMarker(station: station, target: model.mapIsZoomedIn ? 44 : 28)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(station.name), \(station.lines.map(\.label).joined(separator: String(localized: " and ")))")
                }
                .annotationTitles(model.mapIsZoomedIn ? .visible : .hidden)
            }

            ForEach(model.onMap(model.ctrains)) { train in
                Annotation(train.headsign ?? "", coordinate: model.drawn[train.id] ?? train.coordinate, anchor: .center) {
                    Button { model.open(train) } label: { TrainMarker(color: train.tint, mark: train.mark) }
                        .buttonStyle(.plain)
                        .accessibilityLabel(train.spoken)
                }
                .annotationTitles(.hidden)
            }

            if model.showBuses {
                ForEach(model.onMap(model.buses)) { bus in
                    Annotation(bus.routeShortName ?? "", coordinate: model.drawn[bus.id] ?? bus.coordinate, anchor: .center) {
                        Button { model.open(bus) } label: { BusMarker(route: bus.routeShortName, color: bus.tint) }
                            .buttonStyle(.plain)
                            .accessibilityLabel(bus.spoken)
                    }
                    .annotationTitles(.hidden)
                }
            }

            // Planned trip
            if let trip = model.shownTrip {
                ForEach(trip.segments) { segment in
                    if segment.path.count > 1 {
                        MapPolyline(coordinates: segment.path)
                            .stroke(
                                segment.isWalk ? Color.blue : segment.tint,
                                style: StrokeStyle(
                                    lineWidth: segment.isWalk ? 5 : 7,
                                    lineCap: .round,
                                    lineJoin: .round,
                                    dash: segment.isWalk ? [1, 9] : []
                                )
                            )
                    }
                }
            }

            if let route = model.appleRoute {
                MapPolyline(route.polyline)
                    .stroke(.blue, style: StrokeStyle(lineWidth: 6, lineCap: .round, lineJoin: .round,
                                                      dash: model.mode == .walk ? [1, 9] : []))
            }

            if let pin = model.pin {
                Marker(pin.name, coordinate: pin.coordinate)
                    .tint(.red)
            }
        }
        .mapStyle(model.satellite
            ? .hybrid(elevation: .realistic)
            : .standard(elevation: .realistic, pointsOfInterest: .including([.publicTransport, .park, .airport, .university, .hospital])))
        // Centre things in the part of the map that shows above the sheet.
        .safeAreaPadding(.bottom, covered)
        .mapControls {
            MapCompass()
            MapScaleView()
        }
        .onMapCameraChange(frequency: .onEnd) { context in
            model.mapIsZoomedIn = context.region.span.latitudeDelta < 0.06
            model.currentCamera = context.camera
            model.visibleRegion = context.region
            model.is3D = context.camera.pitch > 5
        }
        .onChange(of: model.location.location) { _, _ in model.locationUpdated() }
    }
}

// MARK: - Markers

struct StationMarker: View {
    let station: Station
    /// How big an area answers to a finger. Smaller when stations crowd together.
    let target: CGFloat

    /// Half and half where two lines meet.
    private var ring: LinearGradient {
        let first = station.lines.first?.tint ?? .busGrey
        let second = station.lines.dropFirst().first?.tint ?? first
        return LinearGradient(stops: [.init(color: first, location: 0.5), .init(color: second, location: 0.5)],
                              startPoint: .leading, endPoint: .trailing)
    }

    var body: some View {
        Circle()
            .fill(.white)
            .frame(width: 14, height: 14)
            .overlay(Circle().stroke(ring, lineWidth: 3.5))
            .shadow(color: .black.opacity(0.25), radius: 1.5, y: 1)
            .frame(width: target, height: target)
            .contentShape(Circle())
    }
}

struct TrainMarker: View {
    let color: Color
    /// The line's letter or number, so it isn't told by colour alone.
    let mark: String
    @ScaledMetric(relativeTo: .caption) private var size = 13.0

    var body: some View {
        HStack(spacing: 1) {
            Image(systemName: "tram.fill").font(.system(size: size * 0.8, weight: .bold))
            Text(mark).font(.system(size: size, weight: .heavy))
        }
        .foregroundStyle(color.ink)
        .padding(.horizontal, 4)
        .frame(minWidth: 30, minHeight: 26)
        .background(color, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(.white, lineWidth: 2))
        .shadow(color: .black.opacity(0.3), radius: 2, y: 1)
        .frame(minWidth: 44, minHeight: 44)
        .contentShape(Rectangle())
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}

struct BusMarker: View {
    let route: String?
    let color: Color
    @ScaledMetric(relativeTo: .caption) private var size = 11.0

    var body: some View {
        Text(route ?? "")
            .font(.system(size: size, weight: .bold))
            .foregroundStyle(color.ink)
            .padding(.horizontal, 5)
            .frame(minWidth: 24, minHeight: 18)
            .background(color, in: Capsule())
            .overlay(Capsule().stroke(.white, lineWidth: 1.5))
            .frame(minWidth: 32, minHeight: 32)
            .contentShape(Rectangle())
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }
}

/// Floating map buttons: locate me, 2D/3D, map type.
struct MapButtons: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        VStack(spacing: 0) {
            button("Show my location") { model.centerOnUser() } label: {
                Image(systemName: model.location.isAuthorized ? "location.fill" : "location.slash")
            }
            Divider().frame(width: 36)
            button(model.is3D ? "Flat map" : "3D map") { model.toggle3D() } label: {
                Text(model.is3D ? "2D" : "3D").bold()
            }
            Divider().frame(width: 36)
            button(model.satellite ? "Street map" : "Satellite map") { model.satellite.toggle() } label: {
                Image(systemName: model.satellite ? "map" : "globe.americas.fill")
            }
        }
        .font(.body)
        // Room for larger text, but not so large that it covers the map.
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .background(Color(.systemBackground), in: RoundedRectangle(cornerRadius: 12))
        .shadow(color: .black.opacity(0.15), radius: 4, y: 1)
        .padding(.trailing, 12)
        .padding(.top, 8)
    }

    private func button(_ name: LocalizedStringKey, action: @escaping () -> Void, @ViewBuilder label: () -> some View) -> some View {
        Button(action: action) {
            label().padding(4).frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }
        .accessibilityLabel(name)
        .accessibilityShowsLargeContentViewer { Text(name) }
    }
}
