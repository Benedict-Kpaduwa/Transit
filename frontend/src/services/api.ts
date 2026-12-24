import axios from "axios";
import type { BusStop, LngLat, Station, TrackLine } from "@/types";

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "http://localhost:8000",
  timeout: 45_000,
});

/** GET that lets errors through, so queries can retry and report them. */
async function get<T>(
  url: string,
  params?: Record<string, string | number | undefined>
): Promise<T> {
  const { data } = await api.get<T>(url, { params });
  return data;
}

/* ---- Network ------------------------------------------------------- */

interface PointFeatures<P> {
  features: Array<{ geometry: { coordinates: LngLat }; properties: P }>;
}

export async function getStations(): Promise<{ red: Station[]; blue: Station[] }> {
  const data = await get<
    PointFeatures<{ name: string; line: "RED" | "BLUE"; order: number }>
  >("/lrt/stations/sorted");
  const lines: Record<string, number> = {};
  for (const { properties } of data.features) {
    lines[properties.name] = (lines[properties.name] ?? 0) + 1;
  }
  const stations = data.features.map(({ geometry, properties }): Station => ({
    name: properties.name,
    coords: geometry.coordinates,
    line: properties.line === "RED" ? "Red" : "Blue",
    shared: lines[properties.name] > 1,
    order: properties.order,
  }));
  return {
    red: stations.filter((s) => s.line === "Red"),
    blue: stations.filter((s) => s.line === "Blue"),
  };
}

export async function getTracks(): Promise<TrackLine[]> {
  const data = await get<{
    features: Array<{
      geometry: { coordinates: LngLat[] };
      properties: { line: "RED" | "BLUE" };
    }>;
  }>("/lrt/tracks");
  return data.features.map((f) => ({
    line: f.properties.line === "RED" ? "Red" : "Blue",
    coordinates: f.geometry.coordinates,
  }));
}

export async function getBusStops(): Promise<BusStop[]> {
  const data = await get<
    PointFeatures<{
      stop_id: string;
      stop_name: string;
      stop_code: string;
      routes: string[];
    }>
  >("/stops");
  return data.features.map(({ geometry, properties }) => ({
    id: properties.stop_id,
    name: properties.stop_name,
    code: properties.stop_code,
    coords: geometry.coordinates,
    routes: properties.routes,
  }));
}

export interface RouteShape {
  geometry: GeoJSON.LineString | GeoJSON.MultiLineString;
  properties: { route_short_name: string; route_long_name: string; color: string };
}

export const getRouteShape = (route: string) =>
  get<RouteShape>(`/routes/${encodeURIComponent(route)}/shape`);

/* ---- Vehicles and alerts ------------------------------------------- */

export interface Vehicle {
  vehicle_id: string;
  trip_id: string;
  route_id: string;
  route_short_name: string;
  vehicle_type: "CTrain" | "Bus";
  line: string | null;
  color: string;
  headsign: string | null;
  position: { latitude: number; longitude: number; bearing: number | null };
  timestamp: number;
  /** CTrains only: where the train is between its stops. */
  next_stop?: string;
  next_stop_time?: number;
  delay_seconds?: number;
}

export const getCTrains = async () =>
  (await get<{ vehicles: Vehicle[] }>("/vehicles/ctrains")).vehicles;

export const getBuses = async () =>
  (await get<{ vehicles: Vehicle[] }>("/vehicles/buses")).vehicles;

export interface ServiceAlert {
  id: string;
  title: string;
  description: string;
  routes: string[];
}

export const getAlerts = async () =>
  (await get<{ alerts: ServiceAlert[] }>("/alerts")).alerts;

/* ---- Departures ---------------------------------------------------- */

export interface Arrival {
  trip_id: string;
  route_id: string;
  route_short_name: string;
  vehicle_type: "CTrain" | "Bus";
  line: string | null;
  color: string;
  headsign: string;
  vehicle_id: string | null;
  stop_id: string;
  stop_name: string;
  arrival_timestamp: number;
  minutes_away: number;
  /** False when this is the timetable, not a prediction. */
  realtime: boolean;
  delay_seconds: number;
}

export interface NearbyStop {
  stop: { stop_id: string; stop_name: string; distance_meters: number };
  arrivals: Arrival[];
}

export const getNearbyArrivals = async (
  lat: number,
  lng: number,
  options: { radius: number; limitStops: number; limitArrivals: number; vehicleType: "CTrain" | "Bus" }
) =>
  (
    await get<{ stops: NearbyStop[] }>("/arrivals/nearby", {
      lat,
      lng,
      radius: options.radius,
      limit_stops: options.limitStops,
      limit_arrivals: options.limitArrivals,
      vehicle_type: options.vehicleType,
    })
  ).stops;

export const getStationArrivals = async (name: string) =>
  (
    await get<{ arrivals: Arrival[] }>(
      `/arrivals/station/${encodeURIComponent(name)}`,
      { limit: 12 }
    )
  ).arrivals;

export const getStopArrivals = async (stopId: string) =>
  (
    await get<{ arrivals: Arrival[] }>(`/arrivals/${encodeURIComponent(stopId)}`, {
      limit: 8,
    })
  ).arrivals;

/* ---- Trip planning ------------------------------------------------- */

export interface GeocodingResult {
  name: string;
  place_name: string;
  coordinates: LngLat;
  type: string;
}

export const geocode = async (query: string) =>
  (await get<{ results: GeocodingResult[] }>("/geocode", { q: query })).results;

export interface Coords {
  lng: number;
  lat: number;
}

export interface TripStop {
  name: string;
  stop_id?: string | null;
  coordinates: LngLat;
  time?: number;
}

export interface NavigationStep {
  instruction: string;
  type?: string | null;
  modifier?: string | null;
  distance: number;
  duration: number;
  location: LngLat;
}

export interface TripSegment {
  type: "walk" | "transit" | "drive";
  instruction: string;
  from: TripStop;
  to: TripStop;
  distance: number;
  duration: number;
  departure_time?: number;
  arrival_time?: number;
  geometry: { type: "LineString"; coordinates: LngLat[] };
  steps?: NavigationStep[];
  /* Transit only */
  vehicle_type?: "CTrain" | "Bus";
  route_short_name?: string;
  line?: string | null;
  headsign?: string;
  color?: string;
  num_stops?: number;
  stops?: TripStop[];
  realtime?: boolean;
  delay_seconds?: number;
  later_departures?: number[];
  alerts?: Omit<ServiceAlert, "routes">[];
}

export interface ModeChip {
  type: "walk" | "bus" | "train";
  label?: string;
  color?: string;
  minutes: number;
}

export interface TripRoute {
  id: string;
  segments: TripSegment[];
  mode_chips: ModeChip[];
  summary: {
    total_duration: number;
    total_walking_distance: number;
    transit_line: string | null;
    num_transfers: number;
    fare: string;
    depart_at: number;
    arrive_at: number;
    realtime: boolean;
  };
}

export interface TripPlan {
  success: boolean;
  source?: "transit_api" | "schedule";
  error?: string;
  routes?: TripRoute[];
}

export interface TripTime {
  leaveTime?: number;
  arriveBy?: number;
}

const endpoints = (origin: Coords, destination: Coords) => ({
  origin_lng: origin.lng,
  origin_lat: origin.lat,
  dest_lng: destination.lng,
  dest_lat: destination.lat,
});

export const planTrip = (origin: Coords, destination: Coords, time: TripTime) =>
  get<TripPlan>("/trip/plan", {
    ...endpoints(origin, destination),
    leave_time: time.leaveTime,
    arrive_by: time.arriveBy,
  });

export interface SimpleDirections {
  success: boolean;
  error?: string;
  distance: number;
  duration: number;
  geometry: { type: "LineString"; coordinates: LngLat[] };
  steps: NavigationStep[];
}

export const getDirections = (
  origin: Coords,
  destination: Coords,
  mode: "driving" | "walking"
) =>
  get<SimpleDirections>("/directions/simple", {
    ...endpoints(origin, destination),
    mode,
  });
