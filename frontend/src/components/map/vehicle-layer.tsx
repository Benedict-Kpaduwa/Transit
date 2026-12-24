import { useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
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

interface Entry {
  marker: mapboxgl.Marker;
  root: HTMLElement;
  heading: HTMLElement;
  label: HTMLElement;
}

function createEntry(vehicle: MapVehicle, onClick: () => void): Entry {
  // Mapbox positions the root with a transform; style only what's inside it.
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
  return {
    root,
    marker: new mapboxgl.Marker({ element: root }),
    heading: root.querySelector<HTMLElement>(".vehicle-marker__heading")!,
    label: root.querySelector<HTMLElement>(".vehicle-marker__label")!,
  };
}

function place(entry: Entry, id: string) {
  const position = vehicleAnimator.getPosition(id);
  if (!position) return;
  entry.marker.setLngLat([position.lng, position.lat]);
  entry.heading.hidden = position.bearing === null;
  if (position.bearing !== null) {
    entry.heading.style.transform = `rotate(${position.bearing}deg)`;
  }
}

/**
 * One marker per vehicle. Close up, where the 3D models take over, CSS hides
 * the round badge and leaves the route label floating above the model.
 */
export default function VehicleLayer({ map, vehicles, trackedTripId, onSelect }: Props) {
  const entries = useRef(new Map<string, Entry>());

  useEffect(() => {
    const current = entries.current;
    const unsubscribe = vehicleAnimator.subscribe(() => current.forEach(place));
    return () => {
      unsubscribe();
      current.forEach((entry) => entry.marker.remove());
      current.clear();
    };
  }, [map, onSelect]);

  useEffect(() => {
    const current = entries.current;
    const wanted = new Set(vehicles.map((v) => v.id));
    current.forEach((entry, id) => {
      if (!wanted.has(id)) {
        entry.marker.remove();
        current.delete(id);
      }
    });
    for (const vehicle of vehicles) {
      let entry = current.get(vehicle.id);
      const isNew = !entry;
      if (!entry) {
        entry = createEntry(vehicle, () => onSelect(vehicle.id));
        entry.marker.setLngLat([vehicle.lng, vehicle.lat]);
        current.set(vehicle.id, entry);
      }
      const { root, label } = entry;
      root.style.setProperty("--vehicle-color", vehicle.color);
      root.classList.toggle("is-tracked", vehicle.tripId === trackedTripId);
      root.setAttribute(
        "aria-label",
        `${vehicle.vehicleType} ${vehicle.label} to ${vehicle.headsign}`
      );
      label.textContent = vehicle.label;
      place(entry, vehicle.id);
      if (isNew) entry.marker.addTo(map);
    }
  }, [map, vehicles, trackedTripId, onSelect]);

  return null;
}
