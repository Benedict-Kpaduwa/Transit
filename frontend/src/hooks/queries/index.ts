import { useQuery } from "@tanstack/react-query";
import * as api from "@/services/api";
import type { Coords, TripTime } from "@/services/api";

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
    queryKey: ["nearby-arrivals", location?.lat, location?.lng, options],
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

export const useStopArrivals = (stopId: string) =>
  useQuery({
    queryKey: ["stop-arrivals", stopId],
    queryFn: () => api.getStopArrivals(stopId),
    ...BOARD,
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
  time: TripTime
) =>
  useQuery({
    queryKey: ["trip-plan", origin, destination, time],
    queryFn: () => api.planTrip(origin!, destination!, time),
    enabled: !!origin && !!destination,
    staleTime: 2 * MINUTE,
    retry: 1,
  });

export const useDirections = (
  origin: Coords | null,
  destination: Coords | null,
  mode: "driving" | "walking"
) =>
  useQuery({
    queryKey: ["directions", mode, origin, destination],
    queryFn: () => api.getDirections(origin!, destination!, mode),
    enabled: !!origin && !!destination,
    staleTime: 5 * MINUTE,
    retry: 1,
  });
