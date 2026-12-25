import { prefersReducedMotion } from "@/lib/motion";
import { useEffect, useState } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { MAP_CONSTANTS } from "@/lib/mapbox/constants";
import { vehicleAnimator } from "@/lib/vehicle-animator";

const USER_GESTURES = ["dragstart", "wheel", "touchstart", "rotatestart"] as const;

/**
 * Keep the camera on a moving vehicle: fly to it, then re-centre every frame.
 * Any gesture on the map hands control back until `recenter` is called.
 *
 * `vehicleId` is undefined while the trip being followed isn't in the feed.
 */
export function useFollowVehicle(
  map: MapboxMap | null,
  tripId: string | undefined,
  vehicleId: string | undefined
) {
  const [pausedTrip, setPausedTrip] = useState<string>();
  if (!tripId && pausedTrip) setPausedTrip(undefined);
  const isFollowing = !!tripId && pausedTrip !== tripId;

  useEffect(() => {
    if (!map || !vehicleId || !isFollowing) return;
    const start = vehicleAnimator.getPosition(vehicleId);
    if (!start) return;

    let arrived = false;
    const onArrive = () => {
      arrived = true;
    };
    // First, because without the flight (reduced motion) it has arrived at once.
    map.once("moveend", onArrive);
    const still = prefersReducedMotion();
    map.flyTo({
      center: [start.lng, start.lat],
      zoom: 17.5,
      pitch: 60,
      bearing: (still ? null : start.bearing) ?? map.getBearing(),
      speed: MAP_CONSTANTS.CAMERA.SPEED,
      curve: MAP_CONSTANTS.CAMERA.CURVE,
    });

    const unsubscribe = vehicleAnimator.subscribe(() => {
      const position = arrived && vehicleAnimator.getPosition(vehicleId);
      if (!position) return;
      map.jumpTo({
        center: [position.lng, position.lat],
        bearing: (still ? null : position.bearing) ?? map.getBearing(),
      });
    });

    const pause = (event: { originalEvent?: unknown }) => {
      // Our own camera moves raise rotatestart too, without a DOM event.
      if (event.originalEvent) setPausedTrip(tripId);
    };
    USER_GESTURES.forEach((gesture) => map.on(gesture, pause));

    return () => {
      unsubscribe();
      map.off("moveend", onArrive);
      USER_GESTURES.forEach((gesture) => map.off(gesture, pause));
    };
  }, [map, tripId, vehicleId, isFollowing]);

  return { isFollowing, recenter: () => setPausedTrip(undefined) };
}
