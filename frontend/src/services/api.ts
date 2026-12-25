import axios from "axios";
import { CITY, lineNamed } from "@/lib/city";
import { TrackPath } from "@/lib/track-path";
import type { BusStop, LngLat, Station, TrackLine } from "@/types";
import { language } from "@/lib/i18n";

/** Each city has a server of its own. */
export const API_URL = `${import.meta.env.VITE_API_BASE_URL || "/api"}/${CITY.id}`;

/** Tell the server about a crash. Never throws, and never says where anyone is. */
export function reportError(message: string, stack = ""): void {
  if (!import.meta.env.PROD) return; // while developing, the console is right there
  const body = JSON.stringify({
    message: message.slice(0, 500),
    stack: stack.slice(0, 4000),
    page: window.location.pathname, // without the hash, which can hold places
  });
  fetch(`${API_URL}/client-errors`, {
    method: "POST",
    body,
    headers: { "Content-Type": "application/json" },
    keepalive: true,
  }).catch(() => {});
}

const api = axios.create({
  baseURL: API_URL,
  timeout: 45_000,
  paramsSerializer: { indexes: null }, // a=1&a=2, as the server reads lists
});

/** The server words its own answers. Left out for English, which is what it says anyway. */
const inWords = language === "en" ? {} : { lang: language };

/** GET that lets errors through, so queries can retry and report them. */
async function get<T>(
  url: string,
  params?: Record<string, string | number | string[] | undefined>
): Promise<T> {
  const { data } = await api.get<T>(url, { params: { ...params, ...inWords } });
  return data;
}

/* ---- Network ------------------------------------------------------- */

interface PointFeatures<P> {
  features: Array<{ geometry: { coordinates: LngLat }; properties: P }>;
}

/** In order along each line; a station shared by several is listed once. */
export async function getStations(): Promise<Station[]> {
  const data = await get<PointFeatures<{ name: string; line: string }>>("/lrt/stations");
  return data.features.map(({ geometry, properties }) => ({
    name: properties.name,
    coords: geometry.coordinates,
    // "RED/BLUE" where two lines share it.
    lines: properties.line.split("/").flatMap((name) => lineNamed(name) ?? []),
  }));
}

export async function getTracks(): Promise<TrackLine[]> {
  const data = await get<{
    features: Array<{ geometry: { coordinates: LngLat[] }; properties: { line: string } }>;
  }>("/lrt/tracks");
  return data.features.flatMap((f) => {
    const line = lineNamed(f.properties.line);
    return line ? [{ line, coordinates: f.geometry.coordinates }] : [];
  });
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

/** Which live data the city's server has; some cities publish it only by request. */
export const getLiveSources = async () =>
  (await get<{ live: { buses: boolean; alerts: boolean } }>("/health")).live;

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
  /** Trains only: where the train is between its stops. */
  next_stop?: string;
  next_stop_time?: number;
  delay_seconds?: number;
  /** Trains only: false when it is where the timetable says, not a prediction. */
  realtime?: boolean;
  /** Which track it is on, and how many metres along. */
  shape_id?: string;
  shape_distance?: number;
}

export const getShape = async (id: string) => {
  const shape = await get<{ coordinates: LngLat[]; distances: number[] }>(
    `/shapes/${encodeURIComponent(id)}`
  );
  return new TrackPath(shape.coordinates, shape.distances);
};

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

/** The stop itself, with the routes that call there. */
export async function getStop(stopId: string): Promise<BusStop> {
  const { stop, routes_serving } = await get<{
    stop: {
      stop_id: string;
      stop_code: string;
      stop_name: string;
      coordinates: { latitude: number; longitude: number };
    };
    routes_serving: Array<{ route_short_name: string }>;
  }>(`/arrivals/${encodeURIComponent(stopId)}`, { limit: 1 });
  return {
    id: stop.stop_id,
    name: stop.stop_name,
    code: stop.stop_code,
    coords: [stop.coordinates.longitude, stop.coordinates.latitude],
    routes: routes_serving.map((r) => r.route_short_name),
  };
}

export interface Timetable {
  valid_until: number;
  services: Array<{
    route_short_name: string;
    line: string | null;
    vehicle_type: "CTrain" | "Bus";
    color: string;
    headsign: string;
  }>;
  /** [departure time, index into `services`], soonest first. */
  departures: Array<[number, number]>;
}

export const getTimetable = (stop: { kind: "station" | "stop"; id: string }) =>
  get<Timetable>("/timetable", {
    [stop.kind === "station" ? "station" : "stop_id"]: stop.id,
    days: 3,
  });

export interface Punctuality {
  route_short_name: string;
  on_time_percent: number;
  late_percent: number;
  average_delay_seconds: number;
}

/** Empty until the server has watched a route for long enough to say. */
export const getReliability = async () =>
  (await get<{ routes: Punctuality[] }>("/reliability")).routes;

/* ---- Commute and notifications -------------------------------------- */

/** A usual way to go: stops and walks, never addresses. */
export interface CommuteWay {
  time: string;
  rides: Array<{ from_stop: string; to_stop: string }>;
  walks: number[];
}

export interface CommuteRide {
  trip_id: string;
  name: string;
  route_short_name: string;
  line: string | null;
  vehicle_type: "CTrain" | "Bus";
  color: string;
  headsign: string;
  from: string;
  to: string;
  departs: number;
  arrives: number;
  scheduled: number;
  realtime: boolean;
}

export interface CommuteJourney {
  leave_at: number;
  arrive_at: number;
  /** Too late for work, but the best there is. */
  late: boolean;
  rides: CommuteRide[];
}

export type Direction = "work" | "home";

export interface NextCommute {
  direction: Direction | null;
  target: number;
  /** A stop it uses is gone, so it has to be worked out again. */
  outdated: boolean;
  journey: CommuteJourney | null;
  cancelled: CommuteRide | null;
  alerts: ServiceAlert[];
}

export interface CommuteOption {
  way: CommuteWay;
  journey: CommuteJourney;
}

export const getCommuteOptions = async (question: {
  direction: Direction;
  origin: LngLat;
  destination: LngLat;
  days: number[];
  time: string;
}) => (await api.post<{ options: CommuteOption[] }>("/commute/options", question, { params: inWords })).data.options;

/** What the server keeps for a subscriber, and what it works the next trip out from. */
export interface CommutePlan {
  days: number[];
  work: CommuteWay | null;
  home: CommuteWay | null;
}

export const getNextCommute = async (plan: CommutePlan) =>
  (await api.post<NextCommute>("/commute/next", plan, { params: inWords })).data;

export const getPushKey = async () => (await get<{ key: string }>("/push/key")).key;

export const subscribeToPush = (wishes: {
  subscription: PushSubscriptionJSON;
  routes: string[];
  commute: CommutePlan | null;
  lead_minutes: number;
  lang: string;
}) => api.post("/push/subscribe", wishes);

export const unsubscribeFromPush = (endpoint: string) => api.post("/push/unsubscribe", { endpoint });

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
  type: "walk" | "transit" | "drive" | "bike";
  trip_id?: string | null;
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
  /** Null when nobody publishes it. */
  step_free?: boolean | null;
  alerts?: Omit<ServiceAlert, "routes">[];
  route_id?: string;
  /** On rides that are changed to. */
  connection?: Connection | null;
  /* Driving and cycling to transit only */
  parking_seconds?: number;
  /** "some": part of it is free. Null when nobody has said. */
  parking_fee?: "yes" | "no" | "some" | null;
}

/** A change of vehicles, and how it usually turns out. */
export interface Connection {
  spare_seconds: number;
  /** How often it works, or null until enough has been recorded. */
  percent: number | null;
  level: "likely" | "tight" | "risky" | null;
  next_departure: number | null;
}

export interface ModeChip {
  type: "walk" | "bus" | "train" | "drive" | "bike";
  label?: string;
  color?: string;
  minutes: number;
}

export interface TripRoute {
  id: string;
  segments: TripSegment[];
  mode_chips: ModeChip[];
  /** Lines it goes around because they aren't running. */
  avoids?: string[];
  /** Lines it needs that aren't running. */
  disrupted?: string[];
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

/** One trip as it is running now. */
export interface LiveTrip {
  trip_id: string;
  realtime: boolean;
  cancelled: boolean;
  delay_seconds: number;
  stops: Array<{
    stop_id: string;
    name: string;
    coordinates: LngLat;
    scheduled: number;
    time: number;
    passed: boolean;
    skipped: boolean;
  }>;
}

export const getLiveTrip = (tripId: string, near: number) =>
  get<LiveTrip>(`/trips/${encodeURIComponent(tripId)}/live`, { near: Math.round(near) });

export interface TripTime {
  leaveTime?: number;
  arriveBy?: number;
  stepFree?: boolean;
}

const endpoints = (origin: Coords, destination: Coords) => ({
  origin_lng: origin.lng,
  origin_lat: origin.lat,
  dest_lng: destination.lng,
  dest_lat: destination.lat,
});

/** How to get to the first stop, and routes to go without. */
export interface TripChoices {
  access?: "walk" | "car" | "bike";
  avoid?: string[];
}

export const planTrip = (
  origin: Coords,
  destination: Coords,
  time: TripTime,
  { access, avoid }: TripChoices = {}
) =>
  get<TripPlan>("/trip/plan", {
    ...endpoints(origin, destination),
    leave_time: time.leaveTime,
    arrive_by: time.arriveBy,
    accessibility: time.stepFree ? "strict" : undefined,
    access,
    avoid,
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
  mode: "driving" | "walking" | "cycling"
) =>
  get<SimpleDirections>("/directions/simple", {
    ...endpoints(origin, destination),
    mode,
  });
