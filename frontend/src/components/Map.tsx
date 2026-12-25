import MapList from "@/components/map/map-list";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import mapboxgl from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { X } from "lucide-react";

import { MapContext } from "@/context/map-context";
import { LocationMarker } from "@/components/location-marker";
import { LocationPopup } from "@/components/location-popup";
import { LiveStatus, TrackingPanel } from "@/components/map/live-status";
import MapControls from "@/components/map/map-controls";
import MapStyles from "@/components/map/map-styles";
import StationSheet from "@/components/map/station-sheet";
import { StopPopup, VehiclePopup } from "@/components/map/transit-popups";
import Vehicle3D from "@/components/map/vehicle-3d";
import VehicleLayer from "@/components/map/vehicle-layer";
import { ErrorBoundary } from "@/components/shared/ErrorBoundary";
import TripPlanner from "@/components/trip/trip-planner";
import TripSheet from "@/components/trip/trip-sheet";
import { useBusStops } from "@/hooks/queries";
import { useFollowVehicle } from "@/hooks/useFollowVehicle";
import { useMapVehicles } from "@/hooks/useMapVehicles";
import { useTripGuidance } from "@/hooks/useTripGuidance";
import { useWriteLink } from "@/hooks/useSharedLink";
import { useTripPlanner } from "@/hooks/useTripPlanner";
import { useUserLocation } from "@/hooks/useUserLocation";
import { useIsMobile } from "@/hooks/use-mobile";
import * as layers from "@/lib/map/layers";
import { MAP_CONSTANTS } from "@/lib/mapbox/constants";
import { getRouteShape, type RouteShape, type TripSegment } from "@/services/api";
import { useMapStore } from "@/stores/useMapStore";
import { useTheme } from "@/stores/use-theme-store";
import type { BusStop, LngLat, Station, TrackLine } from "@/types";
import { t } from "@/lib/i18n";

const CAMERA = {
  speed: MAP_CONSTANTS.CAMERA.SPEED,
  curve: MAP_CONSTANTS.CAMERA.CURVE,
} as const;

const HOME_VIEW = {
  center: MAP_CONSTANTS.CENTER,
  zoom: MAP_CONSTANTS.DEFAULT_ZOOM,
  pitch: MAP_CONSTANTS.DEFAULT_PITCH,
  bearing: 0,
  ...CAMERA,
};

const NO_STOPS: BusStop[] = [];

interface MapProps {
  stations: Station[];
  tracks: TrackLine[];
}

function boundsOf(lines: LngLat[][]): mapboxgl.LngLatBounds {
  const bounds = new mapboxgl.LngLatBounds();
  lines.forEach((points) => points.forEach((p) => bounds.extend(p)));
  return bounds;
}

/** Padding that keeps a route clear of the panels, within what fits. */
function routePadding(map: mapboxgl.Map, isMobile: boolean) {
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  if (height < 400) return { top: 16, bottom: 16, left: 16, right: 16 }; // the panel covers it
  return isMobile
    ? { top: 90, bottom: Math.min(height * 0.58, height - 200), left: 40, right: 40 }
    : { top: 170, bottom: 100, left: 60, right: Math.min(480, width * 0.5) };
}

function pin(className: string, html = ""): HTMLElement {
  const el = document.createElement("div");
  el.className = className;
  el.ariaHidden = "true"; // the panels say the same in words
  el.innerHTML = html;
  return el;
}

const DESTINATION_PIN = `<svg width="34" height="44" viewBox="0 0 34 44"><path d="M17 1C8.7 1 2 7.7 2 16c0 10.5 13.1 25.4 14.4 26.6a1 1 0 0 0 1.2 0C18.9 41.4 32 26.5 32 16 32 7.7 25.3 1 17 1Z" fill="#EA4335" stroke="#fff" stroke-width="2"/><circle cx="17" cy="16" r="5.5" fill="#7f1d1d"/></svg>`;

export default function Map({ stations, tracks }: MapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<mapboxgl.Map | null>(null);
  // Counts style loads; 0 while a style is loading. Every drawing effect
  // depends on it, so a new base map gets all of our layers back.
  const [styleEpoch, setStyleEpoch] = useState(0);
  const isMobile = useIsMobile();
  const { resolvedTheme } = useTheme();
  const {
    baseMap,
    showBusStops,
    showTrainLines,
    selectedStation,
    setSelectedStation,
    selectedStop,
    setSelectedStop,
    trackedVehicle,
    setTrackedVehicle,
    searchResult,
    setSearchResult,
    userLocation,
    getDirectionsTo,
    setMapInstance,
    setPlannerOpen,
  } = useMapStore();

  const { vehicles, trains, buses } = useMapVehicles();
  const { data: busStops } = useBusStops(showBusStops);
  const location = useUserLocation();
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [routeShape, setRouteShape] = useState<RouteShape | null>(null);
  const [routeError, setRouteError] = useState(false);
  const [plannedSegments, setPlannedSegments] = useState<TripSegment[] | null>(null);

  /* ---- the map itself -------------------------------------------- */

  const style = layers.styleUrl(baseMap, resolvedTheme);
  const appliedStyle = useRef(style);

  useEffect(() => {
    mapboxgl.accessToken = import.meta.env.VITE_MAPBOX_ACCESS_TOKEN;
    const instance = new mapboxgl.Map({
      container: containerRef.current!,
      style: appliedStyle.current,
      center: MAP_CONSTANTS.CENTER,
      zoom: MAP_CONSTANTS.DEFAULT_ZOOM,
      pitch: MAP_CONSTANTS.DEFAULT_PITCH,
      maxPitch: 75,
      antialias: true,
    });
    let epoch = 0;
    instance.on("style.load", () => setStyleEpoch(++epoch));
    // Covers the window, the sidebar and the mobile header changing size.
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(containerRef.current!);
    instance.once("style.load", () => {
      setMap(instance);
      setMapInstance(instance);
    });
    return () => {
      observer.disconnect();
      setMap(null);
      setMapInstance(null);
      setStyleEpoch(0);
      instance.remove();
    };
  }, [setMapInstance]);

  useEffect(() => {
    if (!map || appliedStyle.current === style) return;
    appliedStyle.current = style;
    // No diffing: a diffed change never fires style.load.
    map.setStyle(style, { diff: false } as Parameters<typeof map.setStyle>[1]);
    // Not drawable until the new style has loaded.
    const pause = () => setStyleEpoch(0);
    pause();
  }, [map, style]);

  /* ---- layers ----------------------------------------------------- */

  const ready = map && styleEpoch ? map : null;

  useEffect(() => {
    if (ready) layers.drawBuildings(ready, resolvedTheme === "dark");
  }, [ready, styleEpoch, resolvedTheme]);

  useEffect(() => {
    if (ready) layers.drawTrainLines(ready, tracks, showTrainLines);
  }, [ready, styleEpoch, tracks, showTrainLines]);

  useEffect(() => {
    if (ready) layers.drawRouteShape(ready, routeShape);
  }, [ready, styleEpoch, routeShape]);

  const visibleStops = (showBusStops && busStops) || NO_STOPS;
  useEffect(() => {
    if (ready) layers.drawBusStops(ready, visibleStops);
  }, [ready, styleEpoch, visibleStops]);

  /* ---- clicks ------------------------------------------------------ */

  useEffect(() => {
    if (!map) return;
    const targets = [layers.BUS_STOP_LAYER, layers.BUS_STOP_CLUSTER_LAYER];
    const hit = (point: mapboxgl.Point) =>
      map.getLayer(targets[0])
        ? map.queryRenderedFeatures(point, { layers: targets })[0]
        : undefined;

    const onClick = (event: mapboxgl.MapMouseEvent) => {
      const feature = hit(event.point);
      const properties = feature?.properties;
      setSelectedVehicleId(null);
      if (!feature || !properties || properties.cluster) setSelectedStop(null);
      if (!feature || !properties) return;
      const coords = (feature.geometry as GeoJSON.Point).coordinates as LngLat;
      if (properties.cluster) {
        const source = map.getSource("bus-stops") as mapboxgl.GeoJSONSource;
        source.getClusterExpansionZoom(properties.cluster_id, (error, zoom) => {
          if (!error && zoom != null) map.easeTo({ center: coords, zoom: zoom + 0.2 });
        });
        return;
      }
      setSelectedStop({
        id: String(properties.id),
        name: properties.name,
        code: String(properties.code),
        coords,
        routes: String(properties.routes).split("|"),
      });
    };
    const onMove = (event: mapboxgl.MapMouseEvent) => {
      map.getCanvas().style.cursor = hit(event.point) ? "pointer" : "";
    };
    map.on("click", onClick);
    map.on("mousemove", onMove);
    return () => {
      map.off("click", onClick);
      map.off("mousemove", onMove);
    };
  }, [map, setSelectedStop]);

  const selectVehicle = useCallback((id: string) => {
    setSelectedStop(null);
    setSelectedVehicleId(id);
  }, [setSelectedStop]);
  // A phone has room for one panel: whatever was asked for last.
  const chosen = selectedStation?.name ?? selectedStop?.id ?? selectedVehicleId;
  useEffect(() => {
    if (chosen && isMobile) setPlannerOpen(false);
  }, [chosen, isMobile, setPlannerOpen]);
  const selectedVehicle = vehicles.find((v) => v.id === selectedVehicleId);

  /* ---- stations ----------------------------------------------------- */

  useEffect(() => {
    if (!map) return;
    const markers = stations.map((station) => {
      const root = document.createElement("button");
      root.type = "button";
      root.className = "station-marker no-press";
      root.setAttribute("aria-label", station.name);
      root.setAttribute("role", "button"); // or Mapbox calls it an image
      root.tabIndex = -1; // MapList is the keyboard's way to them
      root.title = station.name;
      const dot = document.createElement("span");
      // Half and half where two lines meet.
      const [first, second = first] = station.lines.map((line) => line.color);
      dot.style.background = `linear-gradient(90deg, ${first} 50%, ${second} 50%)`;
      root.append(dot);
      root.addEventListener("click", (event) => {
        event.stopPropagation();
        setSelectedStation(station);
      });
      return new mapboxgl.Marker({ element: root }).setLngLat(station.coords).addTo(map);
    });
    // A screen reader stepping to one out of sight would drag the page to it.
    const hideDistant = () => {
      const bounds = map.getBounds();
      markers.forEach((m) => (m.getElement().inert = !bounds?.contains(m.getLngLat())));
    };
    hideDistant();
    map.on("moveend", hideDistant);
    return () => {
      map.off("moveend", hideDistant);
      markers.forEach((m) => m.remove());
    };
  }, [map, stations, setSelectedStation]);

  useEffect(() => {
    if (selectedStation) {
      map?.flyTo({
        center: selectedStation.coords,
        zoom: 15.5,
        pitch: 60,
        // Above the sheet, which covers the lower part of a phone's map.
        offset: isMobile ? [0, -map.getContainer().clientHeight * 0.25] : [0, 0],
        ...CAMERA,
      });
    }
  }, [map, selectedStation, isMobile]);

  useEffect(() => {
    if (!map || !selectedStop) return;
    // Clicked on the map, it's already in view; opened from elsewhere, it isn't.
    if (map.getZoom() >= 13 && map.getBounds()?.contains(selectedStop.coords)) return;
    map.flyTo({ center: selectedStop.coords, zoom: 16, pitch: 50, ...CAMERA });
  }, [map, selectedStop]);

  /* ---- you are here -------------------------------------------------- */

  useEffect(() => {
    if (!map || !userLocation) return;
    const marker = new mapboxgl.Marker({
      element: pin("user-marker", "<span></span><span></span>"),
    })
      .setLngLat(userLocation)
      .addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, userLocation]);

  /* ---- trips ---------------------------------------------------------- */

  const planner = useTripPlanner(setPlannedSegments);
  const guide = useTripGuidance();
  // A trip under way stays on the map whatever is being planned next.
  const tripSegments = guide.trip?.route.segments ?? plannedSegments;
  useEffect(() => {
    if (ready) layers.drawTrip(ready, tripSegments);
  }, [ready, styleEpoch, tripSegments]);

  useWriteLink(
    selectedStation
      ? { kind: "station", name: selectedStation.name }
      : selectedStop
        ? { kind: "stop", id: selectedStop.id }
        : planner.shared
  );

  const ends = useMemo(
    () =>
      tripSegments?.length
        ? {
            start: tripSegments[0].from.coordinates,
            finish: tripSegments[tripSegments.length - 1].to.coordinates,
          }
        : null,
    [tripSegments]
  );

  useEffect(() => {
    if (!map || !ends) return;
    const markers = [
      new mapboxgl.Marker({ element: pin("trip-start") }).setLngLat(ends.start),
      new mapboxgl.Marker({
        element: pin("trip-finish", DESTINATION_PIN),
        anchor: "bottom",
      }).setLngLat(ends.finish),
    ];
    markers.forEach((m) => m.addTo(map));
    return () => markers.forEach((m) => m.remove());
  }, [map, ends]);

  useEffect(() => {
    if (!map || !tripSegments?.length) return;
    // Overhead, so the whole route reads at once.
    map.fitBounds(boundsOf(tripSegments.map((s) => s.geometry.coordinates)), {
      padding: routePadding(map, isMobile),
      maxZoom: 16,
      pitch: 0,
      bearing: 0,
      duration: 1200,
    });
  }, [map, tripSegments, isMobile]);

  /* ---- following a vehicle ---------------------------------------------- */

  const trackedOnMap = trackedVehicle ? vehicles[0] : undefined;
  const follow = useFollowVehicle(map, trackedVehicle?.tripId, trackedOnMap?.id);

  const viewRoute = useCallback(
    async (route: string) => {
      setRouteError(false);
      try {
        const shape = await getRouteShape(route);
        setRouteShape(shape);
        setTrackedVehicle(null); // or the follow camera would snap straight back
        const { geometry } = shape;
        const lines = (
          geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates
        ) as LngLat[][];
        map?.fitBounds(boundsOf(lines), { padding: Math.min(80, map.getContainer().clientHeight / 5), pitch: 0, duration: 1000 });
      } catch (error) {
        console.error("Couldn't load the route", error);
        setRouteError(true);
      }
    },
    [map, setTrackedVehicle]
  );

  const problem = location.error ?? (routeError ? t("Couldn't load that route") : null);
  const resetView = useCallback(() => map?.flyTo(HOME_VIEW), [map]);

  return (
    <MapContext.Provider value={{ map }}>
      <div className="relative h-full w-full overflow-hidden bg-zinc-950">
        {/* Sized, not inset: Mapbox's CSS makes its container position:relative. */}
        <div ref={containerRef} className="h-full w-full" />

        {map && (
          <>
            <VehicleLayer
              map={map}
              vehicles={vehicles}
              trackedTripId={trackedVehicle?.tripId}
              onSelect={selectVehicle}
            />
            {ready && (
              // Without WebGL support for the models, the 2D markers remain.
              <ErrorBoundary fallback={null}>
                <Vehicle3D
                  map={map}
                  styleEpoch={styleEpoch}
                  vehicles={vehicles}
                  darkMap={
                    baseMap === "satellite" ||
                    (baseMap === "default" && resolvedTheme === "dark")
                  }
                />
              </ErrorBoundary>
            )}

            {selectedVehicle && (
              <VehiclePopup
                key={selectedVehicle.id}
                vehicle={selectedVehicle}
                onClose={() => setSelectedVehicleId(null)}
                onViewRoute={viewRoute}
              />
            )}
            {selectedStop && (
              <StopPopup
                key={selectedStop.id}
                stop={selectedStop}
                onClose={() => setSelectedStop(null)}
              />
            )}
            {searchResult && (
              <>
                <LocationMarker at={searchResult.geometry.coordinates} />
                <LocationPopup
                  key={searchResult.properties.mapbox_id}
                  location={searchResult}
                  onGetDirections={getDirectionsTo}
                  onClose={() => setSearchResult(null)}
                />
              </>
            )}

            {isMobile ? (
              <TripSheet planner={planner} guide={guide} />
            ) : (
              <TripPlanner planner={planner} guide={guide} />
            )}
            <MapStyles />
            <MapControls
              onReset={resetView}
              isLocating={location.isLocating}
              onLocate={() =>
                location.locate((found) =>
                  map.flyTo({ center: found, zoom: 15, pitch: 60, ...CAMERA })
                )
              }
            >
              <MapList
                map={map}
                stations={stations}
                vehicles={vehicles}
                onSelectVehicle={selectVehicle}
                className="rounded-2xl border border-zinc-800 bg-zinc-900/95 p-2.5 text-zinc-300 backdrop-blur-sm hover:bg-zinc-800 xl:p-3"
              />
            </MapControls>
          </>
        )}

        <LiveStatus trains={trains} buses={buses} />

        {routeShape && (
          <button
            onClick={() => setRouteShape(null)}
            className="absolute bottom-24 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 w-max max-w-[calc(100vw-2rem)] rounded-full border border-zinc-700 bg-zinc-900/95 px-4 py-2 text-xs font-semibold text-white shadow-lg"
          >
            <span
              className="size-2.5 rounded-full"
              style={{ backgroundColor: routeShape.properties.color }}
            />
            {routeShape.properties.route_long_name || routeShape.properties.route_short_name}
            <X className="size-3.5 text-zinc-400" />
            <span className="sr-only">{t("Hide route")}</span>
          </button>
        )}

        {trackedVehicle && (
          <TrackingPanel
            tracked={trackedVehicle}
            vehicle={trackedOnMap}
            following={follow.isFollowing}
            onRecenter={follow.recenter}
            onStop={() => {
              setTrackedVehicle(null);
              resetView();
            }}
          />
        )}

        {problem && (
          <div
            role="alert"
            className="absolute left-1/2 top-24 z-30 flex -translate-x-1/2 items-center gap-3 rounded-xl bg-red-700 w-max max-w-[calc(100vw-2rem)] px-4 py-2 text-sm font-medium text-white shadow-lg md:top-16"
          >
            {problem}
            <button
              onClick={() => {
                location.clearError();
                setRouteError(false);
              }}
              aria-label={t("Dismiss")}
              className="-m-1 rounded-full p-1.5"
            >
              <X className="size-4" />
            </button>
          </div>
        )}

        <StationSheet
          station={selectedStation}
          isMobile={isMobile}
          onClose={() => {
            setSelectedStation(null);
            resetView();
          }}
        />
      </div>
    </MapContext.Provider>
  );
}
