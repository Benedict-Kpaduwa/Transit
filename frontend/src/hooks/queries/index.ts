import { keepPreviousData, useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import * as api from "@/services/api";
import type { TrackPath } from "@/lib/track-path";
import type { Coords, TripChoices, TripTime } from "@/services/api";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const useStations = () =>
  useQuery({ queryKey: ["stations"], queryFn: api.getStations, staleTime: HOUR });

export const useTracks = () =>
  useQuery({ queryKey: ["tracks"], queryFn: api.getTracks, staleTime: HOUR });

export const useBusStops = (enabled: boolean) =>
  useQuery({
    queryKey: ["bus-stops"],
    queryFn: api.getBusStops,
    enabled,
    staleTime: HOUR,
    gcTime: 24 * HOUR,
  });

/** The backend polls the city's feeds every 10 seconds; match it. */
const LIVE = { refetchInterval: 10_000, staleTime: 5_000 };

export const useCTrains = (enabled: boolean) =>
  useQuery({ queryKey: ["ctrains"], queryFn: api.getCTrains, enabled, ...LIVE });

export const useBuses = (enabled: boolean) =>
  useQuery({ queryKey: ["buses"], queryFn: api.getBuses, enabled, ...LIVE });

const collectShapes = (results: UseQueryResult<TrackPath>[]) =>
  results.map((r) => r.data);

/** The tracks trains are running on: a handful, and they never change. */
export const useShapes = (ids: string[]) =>
  useQueries({
    queries: ids.map((id) => ({
      queryKey: ["shape", id],
      queryFn: () => api.getShape(id),
      staleTime: Infinity,
      structuralSharing: false,
    })),
    combine: collectShapes,
  });

export const useLiveSources = () =>
  useQuery({ queryKey: ["live-sources"], queryFn: api.getLiveSources, staleTime: HOUR });

export const useAlerts = () =>
  useQuery({
    queryKey: ["alerts"],
    queryFn: api.getAlerts,
    refetchInterval: 2 * MINUTE,
    staleTime: MINUTE,
  });

const BOARD = { refetchInterval: 20_000, staleTime: 10_000 };

export const useNearbyArrivals = (
  location: Coords | null,
  options: Parameters<typeof api.getNearbyArrivals>[2]
) =>
  useQuery({
    // To about 100 m, so walking doesn't mean a request per step.
    queryKey: ["nearby-arrivals", location?.lat.toFixed(3), location?.lng.toFixed(3), options],
    placeholderData: keepPreviousData,
    queryFn: () => api.getNearbyArrivals(location!.lat, location!.lng, options),
    enabled: !!location,
    ...BOARD,
  });

export const useStationArrivals = (name: string | null) =>
  useQuery({
    queryKey: ["station-arrivals", name],
    queryFn: () => api.getStationArrivals(name!),
    enabled: !!name,
    ...BOARD,
  });

export const useStopArrivals = (stopId: string | null) =>
  useQuery({
    queryKey: ["stop-arrivals", stopId],
    queryFn: () => api.getStopArrivals(stopId!),
    enabled: !!stopId,
    ...BOARD,
  });

export const useReliability = () =>
  useQuery({ queryKey: ["reliability"], queryFn: api.getReliability, staleTime: HOUR });

const collectTrips = (results: UseQueryResult<api.LiveTrip>[]) => results.map((r) => r.data);

/** The vehicles a trip depends on, refreshed as often as the city's feed. */
export const useLiveTrips = (trips: Array<{ id: string; near: number }>) =>
  useQueries({
    queries: trips.map(({ id, near }) => ({
      queryKey: ["live-trip", id, near],
      queryFn: () => api.getLiveTrip(id, near),
      refetchInterval: 10_000,
      // Guidance matters most with the phone locked or in another app.
      refetchIntervalInBackground: true,
      retry: 1,
    })),
    combine: collectTrips,
  });

export const useNextCommute = (plan: api.CommutePlan | null) =>
  useQuery({
    queryKey: ["commute", plan],
    queryFn: () => api.getNextCommute(plan!),
    enabled: !!plan,
    ...BOARD,
  });

type CommuteQuestion = Parameters<typeof api.getCommuteOptions>[0];

export const useCommuteOptions = (question: CommuteQuestion | null) =>
  useQuery({
    queryKey: ["commute-options", question],
    queryFn: () => api.getCommuteOptions(question!),
    enabled: !!question,
    staleTime: HOUR,
    retry: 1,
  });

export const useGeocode = (query: string, enabled: boolean) => {
  const text = query.trim();
  return useQuery({
    queryKey: ["geocode", text],
    queryFn: () => api.geocode(text),
    enabled: enabled && text.length >= 2,
    staleTime: 5 * MINUTE,
  });
};

export const useTripPlan = (
  origin: Coords | null,
  destination: Coords | null,
  time: TripTime,
  choices: TripChoices = {},
  wanted = true
) =>
  useQuery({
    queryKey: ["trip-plan", origin, destination, time, choices],
    queryFn: () => api.planTrip(origin!, destination!, time, choices),
    enabled: wanted && !!origin && !!destination,
    staleTime: 2 * MINUTE,
    retry: 1,
  });

export const useDirections = (
  origin: Coords | null,
  destination: Coords | null,
  mode: "driving" | "walking" | "cycling",
  wanted = true
) =>
  useQuery({
    queryKey: ["directions", mode, origin, destination],
    queryFn: () => api.getDirections(origin!, destination!, mode),
    enabled: wanted && !!origin && !!destination,
    staleTime: 5 * MINUTE,
    retry: 1,
  });
