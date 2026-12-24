import { useCallback, useEffect, useMemo, useState } from "react";
import { useDirections, useTripPlan } from "@/hooks/queries";
import { useMapStore } from "@/stores/useMapStore";
import { useSavedStore } from "@/stores/useSavedStore";
import type { SharedView } from "@/lib/share-link";
import type { Place } from "@/types";
import type {
  Coords,
  GeocodingResult,
  SimpleDirections,
  TripRoute,
  TripSegment,
  TripTime,
} from "@/services/api";

export type TravelMode = "transit" | "driving" | "walking";
export type TimeMode = "now" | "leave" | "arrive";

export interface TripEnd {
  text: string;
  /** Null until a suggestion is picked. */
  coords: Coords | null;
  isCurrentLocation?: boolean;
}

const EMPTY_END: TripEnd = { text: "", coords: null };
const endAt = ({ name, coordinates: [lng, lat] }: Place): TripEnd => ({
  text: name,
  coords: { lng, lat },
});
const hereAt = (coords: Coords): TripEnd => ({
  text: "Your location",
  coords,
  isCurrentLocation: true,
});
const NO_ROUTES: TripRoute[] = [];

/** Drawn like a one-leg trip. */
function wholeWay(
  mode: "driving" | "walking",
  directions: SimpleDirections,
  origin: TripEnd,
  destination: TripEnd
): TripSegment[] {
  const { coordinates } = directions.geometry;
  return [
    {
      type: mode === "walking" ? "walk" : "drive",
      instruction: `${mode === "walking" ? "Walk" : "Drive"} to ${destination.text}`,
      from: { name: origin.text, coordinates: coordinates[0] },
      to: { name: destination.text, coordinates: coordinates[coordinates.length - 1] },
      distance: directions.distance,
      duration: directions.duration,
      geometry: directions.geometry,
      steps: directions.steps,
    },
  ];
}

/**
 * All of the trip planner's state, shared by the desktop panel and the mobile
 * sheet. `onRoute` receives the segments the map should draw, or null.
 */
export function useTripPlanner(onRoute: (segments: TripSegment[] | null) => void) {
  const store = useMapStore();
  const { userLocation, requestedTrip, clearRequestedTrip } = store;
  const stepFree = useSavedStore((s) => s.stepFree);

  const [origin, setOrigin] = useState<TripEnd>(EMPTY_END);
  const [destination, setDestination] = useState<TripEnd>(EMPTY_END);
  const [mode, setMode] = useState<TravelMode>("transit");
  const [timeMode, setTimeModeState] = useState<TimeMode>("now");
  const [time, setTime] = useState<Date | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSteps, setShowSteps] = useState(false);
  const [fromHere, setFromHere] = useState(false);

  // "Get directions" pressed somewhere, or a shared trip opened. Adjusting
  // state during render is React's documented alternative to an effect here.
  const [handled, setHandled] = useState<typeof requestedTrip>(null);
  if (requestedTrip !== handled) {
    setHandled(requestedTrip);
    if (requestedTrip) {
      const { from, to } = requestedTrip;
      setDestination(endAt(to));
      setShowSteps(false);
      setSelectedId(null);
      if (from) setOrigin(endAt(from));
      if (requestedTrip.mode) setMode(requestedTrip.mode);
      if (requestedTrip.timeMode) {
        setTimeModeState(requestedTrip.timeMode);
        setTime(requestedTrip.time ? new Date(requestedTrip.time * 1000) : null);
      }
      // Directions are from here, unless a start was chosen or sent.
      setFromHere(!from && !origin.coords);
    }
  }
  // The browser may still be finding out where "here" is.
  if (fromHere && userLocation && !origin.coords && !origin.text) {
    setFromHere(false);
    setOrigin(hereAt(userLocation));
  }
  useEffect(() => {
    if (requestedTrip) clearRequestedTrip();
  }, [requestedTrip, clearRequestedTrip]);

  const when = useMemo((): TripTime => {
    if (timeMode === "now" || !time) return { stepFree };
    const unix = Math.floor(time.getTime() / 1000);
    return timeMode === "arrive" ? { arriveBy: unix, stepFree } : { leaveTime: unix, stepFree };
  }, [timeMode, time, stepFree]);

  const transit = useTripPlan(origin.coords, destination.coords, when);
  // Fetched up front so the tabs can compare all three.
  const driving = useDirections(origin.coords, destination.coords, "driving");
  const walking = useDirections(origin.coords, destination.coords, "walking");

  const routes = (transit.data?.success && transit.data.routes) || NO_ROUTES;
  const route = routes.find((r) => r.id === selectedId) ?? routes[0] ?? null;
  const simple = mode === "driving" ? driving : walking;

  const segments = useMemo(() => {
    if (!origin.coords || !destination.coords) return null;
    if (mode === "transit") return route?.segments ?? null;
    return simple.data?.success
      ? wholeWay(mode, simple.data, origin, destination)
      : null;
  }, [mode, route, simple.data, origin, destination]);

  useEffect(() => onRoute(segments), [segments, onRoute]);

  /** Any change to the question invalidates the chosen answer. */
  const edit = <T,>(setter: (value: T) => void) => (value: T) => {
    setter(value);
    setSelectedId(null);
    setShowSteps(false);
  };

  /** The trip as a link; the sender's own location stays private. */
  const shared = useMemo((): SharedView | null => {
    if (!destination.coords) return null;
    const place = ({ text, coords }: TripEnd): Place => ({
      name: text,
      coordinates: [coords!.lng, coords!.lat],
    });
    return {
      kind: "trip",
      from: origin.coords && !origin.isCurrentLocation ? place(origin) : undefined,
      to: place(destination),
      mode,
      timeMode,
      time: time ? Math.floor(time.getTime() / 1000) : undefined,
    };
  }, [origin, destination, mode, timeMode, time]);

  const pick = (result: GeocodingResult): TripEnd => ({
    text: result.name,
    coords: { lng: result.coordinates[0], lat: result.coordinates[1] },
  });

  const clear = useCallback(() => {
    setOrigin(EMPTY_END);
    setDestination(EMPTY_END);
    setSelectedId(null);
    setShowSteps(false);
    setTimeModeState("now");
  }, []);

  return {
    isOpen: store.plannerOpen,
    setOpen: store.setPlannerOpen,
    userLocation,
    origin,
    destination,
    setOrigin: edit(setOrigin),
    setDestination: edit(setDestination),
    pick,
    clear,
    swap: () => {
      setOrigin(destination);
      setDestination(origin);
      setSelectedId(null);
      setShowSteps(false);
    },
    useCurrentLocation: () => {
      if (userLocation) {
        edit(setOrigin)(hereAt(userLocation));
      }
    },
    hasEnds: !!origin.coords && !!destination.coords,
    mode,
    setMode: edit(setMode),
    timeMode,
    setTimeMode: edit((next: TimeMode) => {
      setTimeModeState(next);
      if (next !== "now" && !time) setTime(new Date());
    }),
    time,
    setTime: edit(setTime),
    transit,
    driving,
    walking,
    simple,
    routes,
    route,
    openRoute: (id: string) => {
      setSelectedId(id);
      setShowSteps(true);
    },
    showSteps,
    closeSteps: () => setShowSteps(false),
    segments,
    shared,
    /** Plan again from where the rider is now, leaving straight away. */
    replanFrom: (location: Coords, to: Place) => {
      setOrigin(hereAt(location));
      setDestination(endAt(to));
      setMode("transit");
      setTimeModeState("now");
      setSelectedId(null);
      setShowSteps(false);
      store.setPlannerOpen(true);
    },
  };
}

export type Planner = ReturnType<typeof useTripPlanner>;
