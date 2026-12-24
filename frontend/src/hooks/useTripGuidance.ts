import { useCallback, useEffect, useMemo, useState } from "react";
import { useLiveTrips } from "@/hooks/queries";
import { advance, describe, type Situation } from "@/lib/guidance";
import { mayNotify, notify } from "@/lib/notify";
import { useGuidanceStore } from "@/stores/useGuidanceStore";
import { useMapStore } from "@/stores/useMapStore";
import type { Coords, LiveTrip, TripSegment } from "@/services/api";

const NO_SEGMENTS: TripSegment[] = [];
const TICK_MS = 2_000;

/** Follows the rider through the trip they started. */
export function useTripGuidance() {
  const { trip, progress, announced, start, setProgress, setAnnounced, stop } =
    useGuidanceStore();
  const setUserLocation = useMapStore((s) => s.setUserLocation);
  const active = !!trip;
  const segments = trip?.route.segments ?? NO_SEGMENTS;

  const [now, setNow] = useState(() => Date.now() / 1000);
  // Only a location from this trip counts; an old one would mislead.
  const [location, setLocation] = useState<Coords | null>(null);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now() / 1000), TICK_MS);
    const watch = navigator.geolocation?.watchPosition(
      ({ coords }) => {
        // Indoors and underground, fixes can be hundreds of metres out.
        if (coords.accuracy > 150) return;
        const here = { lng: coords.longitude, lat: coords.latitude };
        setLocation(here);
        setUserLocation(here);
      },
      () => setLocation(null), // carry on by the clock
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 }
    );
    return () => {
      clearInterval(timer);
      if (watch !== undefined) navigator.geolocation.clearWatch(watch);
      setLocation(null);
    };
  }, [active, setUserLocation]);

  // Keep the screen on while there is something to follow, where supported.
  useEffect(() => {
    if (!active) return;
    let lock: WakeLockSentinel | undefined;
    let over = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const got = await navigator.wakeLock?.request("screen");
        if (over) void got?.release();
        else lock = got;
      } catch {
        // Low battery, usually. Not worth mentioning.
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", acquire);
      void lock?.release();
    };
  }, [active]);

  const rides = useMemo(
    () =>
      segments.flatMap((s, i) =>
        s.trip_id && i >= progress.leg ? { id: s.trip_id, near: s.departure_time ?? 0 } : []
      ),
    [segments, progress.leg]
  );
  const statuses = useLiveTrips(rides);

  const situation = useMemo((): Situation | null => {
    if (!trip) return null;
    const live: Record<string, LiveTrip | undefined> = {};
    rides.forEach((ride, i) => (live[ride.id] = statuses[i]));
    return { route: trip.route, live, location, now };
  }, [trip, rides, statuses, location, now]);

  useEffect(() => {
    if (!situation) return;
    if (!progress.startedFrom && situation.location && !progress.setOff) {
      setProgress({ ...progress, startedFrom: situation.location });
      return;
    }
    const next = advance(progress, situation);
    if (next !== progress) setProgress(next);
  }, [situation, progress, setProgress]);

  const guidance = useMemo(
    () => (situation ? describe(progress, situation) : null),
    [situation, progress]
  );

  useEffect(() => {
    if (!guidance?.alertKey || guidance.alertKey === announced) return;
    setAnnounced(guidance.alertKey);
    navigator.vibrate?.(guidance.urgency === "now" ? [200, 100, 200] : 120);
    if (mayNotify() && document.visibilityState === "hidden") {
      void notify(guidance.headline, guidance.detail, "trip");
    }
  }, [guidance, announced, setAnnounced]);

  return {
    trip,
    guidance,
    location,
    hasLocation: !!location,
    start: useCallback(
      (route: Parameters<typeof start>[0]) => {
        setNow(Date.now() / 1000);
        // Where they were a moment ago is close enough to measure from.
        start(route, null);
      },
      [start]
    ),
    stop,
  };
}

export type TripGuide = ReturnType<typeof useTripGuidance>;
