import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import mapboxgl from "mapbox-gl";
import { useMap } from "@/context/map-context";
import { vehicleAnimator } from "@/lib/vehicle-animator";
import type { LngLat } from "@/types";

interface PopupProps {
  at: LngLat;
  /** Stay attached to this moving vehicle. */
  followId?: string;
  offset?: number;
  children: React.ReactNode;
}

/** React content in a Mapbox popup. The parent decides when it closes. */
export default function Popup({ at, followId, offset = 16, children }: PopupProps) {
  const { map } = useMap();
  const [container] = useState(() => document.createElement("div"));
  const popupRef = useRef<mapboxgl.Popup | null>(null);
  const [lng, lat] = at;

  useEffect(() => {
    if (!map) return;
    const popup = new mapboxgl.Popup({
      closeButton: false,
      closeOnClick: false,
      focusAfterOpen: false,
      maxWidth: "none",
      offset,
    }).setDOMContent(container);
    popupRef.current = popup;
    return () => {
      popup.remove();
      popupRef.current = null;
    };
  }, [map, container, offset]);

  useEffect(() => {
    if (!map || !popupRef.current) return;
    popupRef.current.setLngLat([lng, lat]);
    if (!popupRef.current.isOpen()) popupRef.current.addTo(map);
  }, [map, lng, lat, offset]);

  useEffect(() => {
    if (!followId) return;
    const follow = () => {
      const position = vehicleAnimator.getPosition(followId);
      if (position) popupRef.current?.setLngLat([position.lng, position.lat]);
    };
    follow();
    return vehicleAnimator.subscribe(follow);
  }, [followId, lng, lat]);

  return createPortal(children, container);
}
