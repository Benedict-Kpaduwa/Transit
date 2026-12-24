import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import mapboxgl from "mapbox-gl";
import { MapPin } from "lucide-react";
import { useMap } from "@/context/map-context";
import type { LngLat } from "@/types";

/** The pin on a search result. */
export function LocationMarker({ at }: { at: LngLat }) {
  const { map } = useMap();
  const [element] = useState(() => document.createElement("div"));
  const [lng, lat] = at;

  useEffect(() => {
    if (!map) return;
    const marker = new mapboxgl.Marker({ element }).setLngLat([lng, lat]).addTo(map);
    return () => {
      marker.remove();
    };
  }, [map, element, lng, lat]);

  return createPortal(
    <div className="flex size-9 items-center justify-center rounded-full bg-blue-500 text-white shadow-lg ring-4 ring-blue-500/30 animate-location-bounce">
      <MapPin className="size-5 stroke-[2.5px]" />
    </div>,
    element
  );
}
