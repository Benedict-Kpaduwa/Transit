import { useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
import { CITY } from "@/lib/city";
import { vehicleAnimator } from "@/lib/vehicle-animator";

export interface MapVehicle {
  id: string;
  tripId: string;
  lng: number;
  lat: number;
  bearing: number | null;
  vehicleType: "CTrain" | "Bus";
  /** Route number for API lookups. */
  route: string;
  /** What to show: "Red", "MAX Orange", "9". */
  label: string;
  headsign: string;
  color: string;
  timestamp: number;
  nextStop?: string;
  nextStopTime?: number;
  delay?: number;
  /** False when it is drawn from the timetable alone. */
  live: boolean;
  /** Trains only: the track it runs on, and metres along it. */
  shapeId?: string;
  shapeDistance?: number;
}

interface Props {
  map: mapboxgl.Map;
  vehicles: MapVehicle[];
  trackedTripId?: string;
  onSelect: (id: string) => void;
}

const ICONS = {
  CTrain:
    '<path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/>',
  Bus: '<path d="M4 6 2 7"/><path d="M10 6h4"/><path d="m22 7-2-1"/><rect width="16" height="16" x="4" y="3" rx="2"/><path d="M4 11h16"/><path d="M8 15h.01"/><path d="M16 15h.01"/><path d="M6 19v2"/><path d="M18 21v-2"/>',
};

/** Further out than this, badges shrink to dots so the city stays readable. */
const DETAIL_ZOOM = 12.5;
/** Moves smaller than this many pixels aren't worth redrawing. */
const MIN_MOVE = 0.25;

interface Entry {
  root: HTMLElement;
  heading: HTMLElement;
  label: HTMLElement;
  x: number;
  y: number;
  bearing: number | null;
  hidden: boolean;
}

function createEntry(vehicle: MapVehicle, onClick: () => void): Entry {
  // The root is positioned with a transform; style only what's inside it.
  const root = document.createElement("button");
  root.type = "button";
  root.className = `vehicle-marker no-press is-${vehicle.vehicleType === "Bus" ? "bus" : "train"}`;
  root.innerHTML = `
    <span class="vehicle-marker__heading"></span>
    <span class="vehicle-marker__dot"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[vehicle.vehicleType]}</svg></span>
    <span class="vehicle-marker__label"></span>`;
  root.addEventListener("click", (event) => {
    event.stopPropagation(); // otherwise the map click closes the popup again
    onClick();
  });
  root.hidden = true; // until it has a place
  return {
    root,
    heading: root.querySelector<HTMLElement>(".vehicle-marker__heading")!,
    label: root.querySelector<HTMLElement>(".vehicle-marker__label")!,
    x: NaN,
    y: NaN,
    bearing: NaN,
    hidden: true,
  };
}

/**
 * Put every badge where its vehicle is.
 *
 * These aren't mapboxgl.Markers: each of those checks on the state of the
 * whole map every time it moves, which at rush hour, with 700 vehicles moving
 * every frame, halves the frame rate.
 */
function placeAll(map: mapboxgl.Map, entries: Map<string, Entry>) {
  if (!entries.size) return;
  // Also keeps out what's behind the camera, which would project upside down.
  const bounds = map.getBounds();
  if (!bounds) return;
  const [west, south, east, north] = bounds.toArray().flat();
  const { clientWidth, clientHeight } = map.getContainer();
  entries.forEach((entry, id) => {
    const at = vehicleAnimator.getPosition(id);
    const nearby =
      at && at.lng > west && at.lng < east && at.lat > south && at.lat < north;
    const point = nearby ? map.project([at.lng, at.lat]) : null;
    const hidden =
      !point ||
      point.x < -40 ||
      point.y < -40 ||
      point.x > clientWidth + 40 ||
      point.y > clientHeight + 40;
    if (hidden !== entry.hidden) entry.root.hidden = entry.hidden = hidden;
    if (hidden) return;
    if (!(Math.hypot(point.x - entry.x, point.y - entry.y) < MIN_MOVE)) {
      entry.x = point.x;
      entry.y = point.y;
      entry.root.style.transform = `translate(${point.x.toFixed(1)}px, ${point.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
    const { bearing } = at!;
    if (bearing !== entry.bearing) {
      entry.bearing = bearing;
      entry.heading.hidden = bearing === null;
      if (bearing !== null) entry.heading.style.transform = `rotate(${bearing}deg)`;
    }
  });
}

/**
 * One badge per vehicle. Close up, where the 3D models take over, CSS hides
 * the round badge and leaves the route label floating above the model.
 */
export default function VehicleLayer({ map, vehicles, trackedTripId, onSelect }: Props) {
  const entries = useRef(new Map<string, Entry>());

  useEffect(() => {
    const current = entries.current;
    const container = map.getContainer();
    const place = () => placeAll(map, current);
    const updateDetail = () => {
      const far = map.getZoom() < DETAIL_ZOOM;
      container.classList.toggle("vehicles-far", far);
      // Hundreds of dots would bury everything else in the tab order.
      current.forEach(({ root }) => (root.tabIndex = far ? -1 : 0));
    };
    const unsubscribe = vehicleAnimator.subscribe(place);
    updateDetail();
    map.on("render", place);
    map.on("zoom", updateDetail);
    return () => {
      unsubscribe();
      map.off("render", place);
      map.off("zoom", updateDetail);
      container.classList.remove("vehicles-far");
      current.forEach((entry) => entry.root.remove());
      current.clear();
    };
  }, [map, onSelect]);

  useEffect(() => {
    const current = entries.current;
    const wanted = new Set(vehicles.map((v) => v.id));
    current.forEach((entry, id) => {
      if (!wanted.has(id)) {
        entry.root.remove();
        current.delete(id);
      }
    });
    for (const vehicle of vehicles) {
      let entry = current.get(vehicle.id);
      if (!entry) {
        entry = createEntry(vehicle, () => onSelect(vehicle.id));
        entry.root.tabIndex = map.getZoom() < DETAIL_ZOOM ? -1 : 0;
        map.getCanvasContainer().append(entry.root);
        current.set(vehicle.id, entry);
      }
      const { root, label } = entry;
      root.style.setProperty("--vehicle-color", vehicle.color);
      root.classList.toggle("is-tracked", vehicle.tripId === trackedTripId);
      root.setAttribute(
        "aria-label",
        `${vehicle.vehicleType === "Bus" ? "Bus" : CITY.rail} ${vehicle.label} to ${vehicle.headsign}`
      );
      label.textContent = vehicle.label;
    }
    placeAll(map, current);
  }, [map, vehicles, trackedTripId, onSelect]);

  return null;
}
