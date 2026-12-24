import { useEffect, useMemo } from "react";
import { useBuses, useCTrains, useShapes } from "@/hooks/queries";
import { vehicleAnimator } from "@/lib/vehicle-animator";
import { useMapStore } from "@/stores/useMapStore";
import type { MapVehicle } from "@/components/map/vehicle-layer";
import type { Vehicle } from "@/services/api";

const toMapVehicle = (v: Vehicle): MapVehicle => ({
  id: v.vehicle_id,
  tripId: v.trip_id,
  lng: v.position.longitude,
  lat: v.position.latitude,
  bearing: v.position.bearing,
  vehicleType: v.vehicle_type,
  route: v.route_short_name,
  label: v.line ?? v.route_short_name,
  headsign: v.headsign ?? "",
  color: v.color,
  timestamp: v.timestamp,
  nextStop: v.next_stop,
  nextStopTime: v.next_stop_time,
  delay: v.realtime === false ? undefined : v.delay_seconds,
  live: v.realtime !== false,
  shapeId: v.shape_id,
  shapeDistance: v.shape_distance,
});

/** The vehicles to draw: whatever is switched on, or just the one followed. */
export function useMapVehicles() {
  const { showLiveTrains, showLiveBuses, trackedVehicle } = useMapStore();
  const trackingTrain = trackedVehicle?.vehicleType === "CTrain";
  const trackingBus = trackedVehicle?.vehicleType === "Bus";
  const trains = useCTrains(showLiveTrains || trackingTrain);
  const buses = useBuses(showLiveBuses || trackingBus);

  const vehicles = useMemo(() => {
    if (trackedVehicle) {
      const pool = trackedVehicle.vehicleType === "CTrain" ? trains.data : buses.data;
      const match = pool?.find((v) => v.trip_id === trackedVehicle.tripId);
      return match ? [toMapVehicle(match)] : [];
    }
    return [
      ...(showLiveTrains ? trains.data ?? [] : []),
      ...(showLiveBuses ? buses.data ?? [] : []),
    ].map(toMapVehicle);
  }, [trackedVehicle, showLiveTrains, showLiveBuses, trains.data, buses.data]);

  const shapeIds = useMemo(
    () => [...new Set(vehicles.flatMap((v) => v.shapeId ?? []))].sort(),
    [vehicles]
  );
  const shapes = useShapes(shapeIds);

  useEffect(() => {
    vehicleAnimator.setVehicles(
      vehicles.map((v) => {
        const path = v.shapeId ? shapes[shapeIds.indexOf(v.shapeId)] : undefined;
        return path ? { ...v, track: { path, distance: v.shapeDistance ?? 0 } } : v;
      })
    );
  }, [vehicles, shapes, shapeIds]);
  useEffect(() => () => vehicleAnimator.clear(), []);

  return { vehicles, trains, buses };
}
