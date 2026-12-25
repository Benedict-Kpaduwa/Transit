import type {
  ExpressionSpecification,
  GeoJSONSource,
  LayerSpecification,
  Map as MapboxMap,
} from "mapbox-gl";
import { CITY } from "@/lib/city";
import type { BusStop, TrackLine } from "@/types";
import type { RouteShape, TripSegment } from "@/services/api";
import type { BaseMap } from "@/stores/useMapStore";

/**
 * Everything we draw on top of the base map. Replacing the base style (theme,
 * satellite) throws all of it away, so each function can be called again at
 * any time and leaves the map in the same state.
 */

export function styleUrl(baseMap: BaseMap, theme: "dark" | "light"): string {
  const name = {
    default: theme === "dark" ? "dark-v11" : "light-v11",
    satellite: "satellite-streets-v12",
    terrain: "outdoors-v12",
  }[baseMap];
  return `mapbox://styles/mapbox/${name}`;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function setData(
  map: MapboxMap,
  id: string,
  data: GeoJSON.FeatureCollection,
  options: { cluster?: boolean; clusterMaxZoom?: number; clusterRadius?: number } = {}
) {
  const source = map.getSource(id) as GeoJSONSource | undefined;
  if (source) source.setData(data);
  else map.addSource(id, { type: "geojson", data, ...options });
}

/** Add a layer once, under the base map's labels unless told otherwise. */
function ensureLayer(map: MapboxMap, layer: LayerSpecification, onTop = false) {
  if (map.getLayer(layer.id)) return;
  const label = map
    .getStyle()
    ?.layers.find((l) => l.type === "symbol" && l.layout?.["text-field"])?.id;
  map.addLayer(layer, onTop ? undefined : label);
}

const line = (
  coordinates: GeoJSON.Position[],
  properties: GeoJSON.GeoJsonProperties = {}
): GeoJSON.Feature => ({
  type: "Feature",
  geometry: { type: "LineString", coordinates },
  properties,
});

const point = (
  coordinates: GeoJSON.Position,
  properties: GeoJSON.GeoJsonProperties = {}
): GeoJSON.Feature => ({
  type: "Feature",
  geometry: { type: "Point", coordinates },
  properties,
});

const ROUND = { "line-join": "round", "line-cap": "round" } as const;

/** Lines thicken with zoom so they read at city and street level alike. */
const widthByZoom = (low: number, high: number): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  ["zoom"],
  10,
  low,
  16,
  high,
];

export function drawBuildings(map: MapboxMap, dark: boolean) {
  if (!map.getSource("composite")) return;
  ensureLayer(map, {
    id: "3d-buildings",
    type: "fill-extrusion",
    source: "composite",
    "source-layer": "building",
    filter: ["==", "extrude", "true"],
    minzoom: 14,
    paint: {
      "fill-extrusion-color": dark ? "#3f3f46" : "#d1d5db",
      // Rise out of the ground while zooming in instead of popping up.
      "fill-extrusion-height": [
        "interpolate", ["linear"], ["zoom"], 14, 0, 14.6, ["get", "height"],
      ],
      "fill-extrusion-base": [
        "interpolate", ["linear"], ["zoom"], 14, 0, 14.6, ["get", "min_height"],
      ],
      "fill-extrusion-opacity": 0.65,
    },
  });
}

export function drawTrainLines(map: MapboxMap, tracks: TrackLine[], visible: boolean) {
  // Each line has a track per direction, metres apart. Draw the eastbound one
  // and set neighbouring lines apart so both can be seen where they share it,
  // as Calgary's do along 7 Avenue.
  const features = tracks
    .filter((t) => t.coordinates[0][0] < t.coordinates[t.coordinates.length - 1][0])
    .map((t) =>
      line(t.coordinates, {
        color: t.line.color,
        side: CITY.lines.indexOf(t.line) % 2 ? 1 : -1,
      })
    );
  setData(map, "train-lines", visible ? { type: "FeatureCollection", features } : EMPTY);
  ensureLayer(map, {
    id: "train-lines",
    type: "line",
    source: "train-lines",
    layout: ROUND,
    paint: {
      "line-color": ["get", "color"],
      "line-width": widthByZoom(3, 6),
      "line-offset": [
        "interpolate", ["linear"], ["zoom"],
        10, ["*", 1.5, ["get", "side"]],
        16, ["*", 3, ["get", "side"]],
      ],
      "line-opacity": 0.85,
    },
  });
}

export function drawRouteShape(map: MapboxMap, shape: RouteShape | null) {
  setData(
    map,
    "viewed-route",
    shape
      ? {
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              geometry: shape.geometry,
              properties: { color: shape.properties.color },
            },
          ],
        }
      : EMPTY
  );
  ensureLayer(map, {
    id: "viewed-route",
    type: "line",
    source: "viewed-route",
    layout: ROUND,
    paint: {
      "line-color": ["get", "color"],
      "line-width": widthByZoom(3, 7),
      "line-opacity": 0.85,
    },
  });
}

export const BUS_STOP_LAYER = "bus-stops";
export const BUS_STOP_CLUSTER_LAYER = "bus-stop-clusters";

export function drawBusStops(map: MapboxMap, stops: BusStop[]) {
  setData(
    map,
    "bus-stops",
    {
      type: "FeatureCollection",
      features: stops.map((s) =>
        point(s.coords, { id: s.id, name: s.name, code: s.code, routes: s.routes.join("|") })
      ),
    },
    { cluster: true, clusterMaxZoom: 14, clusterRadius: 50 }
  );
  ensureLayer(
    map,
    {
      id: BUS_STOP_CLUSTER_LAYER,
      type: "circle",
      source: "bus-stops",
      filter: ["has", "point_count"],
      paint: {
        "circle-color": "#16a34a",
        "circle-radius": ["step", ["get", "point_count"], 14, 25, 18, 100, 24, 500, 30],
        "circle-opacity": 0.85,
        "circle-stroke-width": 2,
        "circle-stroke-color": "rgba(255,255,255,0.7)",
      },
    },
    true
  );
  ensureLayer(
    map,
    {
      id: "bus-stop-counts",
      type: "symbol",
      source: "bus-stops",
      filter: ["has", "point_count"],
      layout: {
        "text-field": ["get", "point_count_abbreviated"],
        "text-font": ["DIN Offc Pro Medium", "Arial Unicode MS Bold"],
        "text-size": 12,
        "text-allow-overlap": true,
      },
      paint: { "text-color": "#ffffff" },
    },
    true
  );
  ensureLayer(
    map,
    {
      id: BUS_STOP_LAYER,
      type: "circle",
      source: "bus-stops",
      filter: ["!", ["has", "point_count"]],
      paint: {
        "circle-color": "#22c55e",
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 3.5, 17, 9],
        "circle-stroke-width": 1.5,
        "circle-stroke-color": "#ffffff",
      },
    },
    true
  );
}

export function drawTrip(map: MapboxMap, segments: TripSegment[] | null) {
  const legs = segments ?? [];
  setData(map, "trip-lines", {
    type: "FeatureCollection",
    features: legs.map((s) =>
      line(s.geometry.coordinates, {
        walk: s.type === "walk",
        color: s.type === "drive" ? "#4285F4" : s.type === "bike" ? "#0D9488" : s.color ?? "#22c55e",
      })
    ),
  });
  setData(map, "trip-stops", {
    type: "FeatureCollection",
    features: legs.flatMap((s) =>
      (s.stops ?? []).map((stop, i, all) =>
        point(stop.coordinates, {
          color: s.color,
          end: i === 0 || i === all.length - 1,
        })
      )
    ),
  });
  ensureLayer(map, {
    id: "trip-casing",
    type: "line",
    source: "trip-lines",
    filter: ["!", ["get", "walk"]],
    layout: ROUND,
    paint: { "line-color": "#ffffff", "line-width": widthByZoom(7, 13) },
  });
  ensureLayer(map, {
    id: "trip-ride",
    type: "line",
    source: "trip-lines",
    filter: ["!", ["get", "walk"]],
    layout: ROUND,
    paint: { "line-color": ["get", "color"], "line-width": widthByZoom(4, 9) },
  });
  ensureLayer(map, {
    // Zero-length dashes with round caps render as a trail of dots.
    id: "trip-walk",
    type: "line",
    source: "trip-lines",
    filter: ["get", "walk"],
    layout: ROUND,
    paint: {
      "line-color": "#4285F4",
      "line-width": widthByZoom(5, 8),
      "line-dasharray": [0, 1.8],
    },
  });
  ensureLayer(
    map,
    {
      id: "trip-stops",
      type: "circle",
      source: "trip-stops",
      paint: {
        "circle-color": "#ffffff",
        "circle-radius": ["case", ["get", "end"], 6, 3],
        "circle-stroke-color": ["get", "color"],
        "circle-stroke-width": ["case", ["get", "end"], 3.5, 1.5],
      },
    },
    true
  );
}
