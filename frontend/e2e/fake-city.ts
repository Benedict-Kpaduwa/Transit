import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import type { LiveTrip, TripRoute } from "../src/services/api";

/** A city with one line running due north, one bus, and nothing else. */

const at = (lat: number): [number, number] => [-114.07, lat];
export const START = { lat: 51.0405, lng: -114.07 };
export const PLACES = { alpha: at(51.042), beta: at(51.052), gamma: at(51.062), work: at(51.0635) };

const point = (coordinates: [number, number], properties: object) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates },
  properties,
});
const collection = (features: object[]) => ({ type: "FeatureCollection", features });

/** Walk to Alpha, train to Gamma, walk to work. Times in seconds from `now`. */
export function plannedTrip(now: number): TripRoute {
  const board = now + 600;
  const place = (name: string, coordinates: [number, number], stop_id?: string) => ({
    name,
    coordinates,
    stop_id,
  });
  const alpha = place("Alpha Station", PLACES.alpha, "A");
  const gamma = place("Gamma Station", PLACES.gamma, "C");
  const line = (...coordinates: [number, number][]) => ({ type: "LineString" as const, coordinates });
  return {
    id: "route-0",
    segments: [
      {
        type: "walk",
        instruction: "Walk 170 m to Alpha Station",
        from: place("Your start point", [START.lng, START.lat]),
        to: alpha,
        distance: 170,
        duration: 120,
        departure_time: board - 180,
        arrival_time: board - 60,
        geometry: line([START.lng, START.lat], PLACES.alpha),
        steps: [],
      },
      {
        type: "transit",
        instruction: "Take the Red Line towards Gamma",
        trip_id: "T1",
        vehicle_type: "CTrain",
        route_short_name: "Red",
        line: "Red Line",
        headsign: "Gamma",
        color: "#DC143C",
        from: alpha,
        to: gamma,
        num_stops: 2,
        stops: [
          { ...alpha, time: board },
          { ...place("Beta Station", PLACES.beta, "B"), time: board + 180 },
          { ...gamma, time: board + 360 },
        ],
        distance: 2200,
        duration: 360,
        departure_time: board,
        arrival_time: board + 360,
        realtime: true,
        delay_seconds: 0,
        later_departures: [],
        step_free: true,
        alerts: [],
        geometry: line(PLACES.alpha, PLACES.beta, PLACES.gamma),
      },
      {
        type: "walk",
        instruction: "Walk 170 m to your destination",
        from: gamma,
        to: place("your destination", PLACES.work),
        distance: 170,
        duration: 120,
        departure_time: board + 360,
        arrival_time: board + 480,
        geometry: line(PLACES.gamma, PLACES.work),
        steps: [],
      },
    ],
    mode_chips: [{ type: "train", label: "Red", color: "#DC143C", minutes: 6 }],
    summary: {
      total_duration: 660,
      total_walking_distance: 340,
      transit_line: "Red Line",
      num_transfers: 0,
      fare: "$4.00",
      depart_at: board - 180,
      arrive_at: board + 480,
      realtime: true,
    },
  };
}

/** The same, reached by car or bike: drive to Alpha, park, then the train. */
export function rideAndTrain(now: number, type: "drive" | "bike"): TripRoute {
  const trip = plannedTrip(now);
  const [walk, ...rest] = trip.segments;
  const name = type === "drive" ? "Alpha park and ride" : "Alpha Station";
  trip.id = `${type}-0`;
  trip.segments = [
    {
      ...walk,
      type,
      instruction: type === "drive" ? `Drive to ${name}` : `Cycle to ${name}`,
      to: { ...walk.to, name },
      distance: 2500,
      duration: 240,
      parking_seconds: type === "drive" ? 240 : 120,
      parking_fee: type === "drive" ? "some" : null,
      departure_time: now + 60,
      arrival_time: now + 300,
    },
    ...rest,
  ];
  trip.mode_chips = [{ type, minutes: 4 }, ...trip.mode_chips];
  trip.summary = { ...trip.summary, depart_at: now + 60, total_duration: 1020 };
  return trip;
}

/** The bus instead, for when the train isn't running. */
export function busTrip(now: number): TripRoute {
  const trip = plannedTrip(now);
  trip.id = "bus-0";
  Object.assign(trip.segments[1], {
    vehicle_type: "Bus", route_short_name: "9", route_id: "9", line: null, color: "#22c55e",
    trip_id: "B9", instruction: "Take Route 9 towards Gamma",
  });
  trip.mode_chips = [{ type: "bus", label: "9", color: "#22c55e", minutes: 9 }];
  trip.summary = { ...trip.summary, transit_line: "Route 9", total_duration: 900 };
  return trip;
}

export function liveTrip(route: TripRoute, now: number, delay = 0): LiveTrip {
  const ride = route.segments.find((s) => s.type === "transit")!;
  return {
    trip_id: "T1",
    realtime: true,
    cancelled: false,
    delay_seconds: delay,
    stops: ride.stops!.map((s) => ({
      stop_id: s.stop_id!,
      name: s.name,
      coordinates: s.coordinates,
      scheduled: s.time!,
      time: s.time! + delay,
      passed: s.time! + delay < now,
      skipped: false,
    })),
  };
}

export interface City {
  trip: TripRoute;
  live: LiveTrip | null;
  /** Requests received, by path. */
  calls: URL[];
  alerts: object[];
  /** Bodies posted, by path. */
  posts: Record<string, unknown[]>;
}

export async function build(context: BrowserContext): Promise<City> {
  const now = Math.floor(Date.now() / 1000);
  const trip = plannedTrip(now);
  const city: City = { trip, live: liveTrip(trip, now), calls: [], alerts: [], posts: {} };

  const arrival = (stop: string, name: string, minutes: number) => ({
    trip_id: `${stop}-${minutes}`,
    route_id: "201",
    route_short_name: "201",
    vehicle_type: "CTrain",
    line: "Red",
    color: "#DC143C",
    headsign: "Gamma",
    vehicle_id: null,
    stop_id: stop,
    stop_name: name,
    arrival_timestamp: now + minutes * 60,
    minutes_away: minutes,
    realtime: true,
    delay_seconds: 0,
  });
  const vehicle = (id: string, bus: boolean, [longitude, latitude]: [number, number]) => ({
    vehicle_id: id,
    trip_id: id,
    route_id: bus ? "9" : "201",
    route_short_name: bus ? "9" : "201",
    vehicle_type: bus ? "Bus" : "CTrain",
    line: bus ? null : "Red",
    color: bus ? "#22c55e" : "#DC143C",
    headsign: "Gamma",
    position: { latitude, longitude, bearing: 0 },
    timestamp: now,
    ...(bus ? {} : { shape_id: "S1", shape_distance: 1000 }),
  });

  const journey = {
    leave_at: now + 1200,
    arrive_at: now + 3000,
    late: false,
    rides: [
      {
        trip_id: "T1", name: "Red Line", route_short_name: "201", line: "Red",
        vehicle_type: "CTrain", color: "#DC143C", headsign: "Gamma",
        from: "Alpha Station", to: "Gamma Station",
        departs: now + 1380, arrives: now + 2880, scheduled: now + 1200, realtime: true,
      },
    ],
  };

  const planned = (query: URLSearchParams) => {
    const access = query.get("access");
    if (access === "car") return [rideAndTrain(now, "drive")];
    if (access === "bike") return [rideAndTrain(now, "bike")];
    return query.getAll("avoid").includes("201") ? [busTrip(now)] : [city.trip];
  };

  const answer = (url: URL): object | null => {
    const path = decodeURIComponent(url.pathname.replace(/^\/api\/\w+/, ""));
    if (path.startsWith("/arrivals/station/")) {
      return { arrivals: [arrival("A", "Alpha", 3), arrival("A", "Alpha", 14)] };
    }
    if (path === "/arrivals/nearby") {
      return {
        stops: [
          {
            stop: { stop_id: "A", stop_name: "Alpha Station", distance_meters: 170 },
            arrivals: [arrival("A", "Alpha", 3)],
          },
        ],
      };
    }
    if (path.startsWith("/arrivals/")) {
      return {
        stop: {
          stop_id: path.slice(10),
          stop_code: "1234",
          stop_name: "Centre St @ 16 Av",
          coordinates: { latitude: 51.05, longitude: -114.06 },
        },
        routes_serving: [{ route_short_name: "9" }],
        arrivals: [arrival("S", "Centre St", 5)],
      };
    }
    if (path.startsWith("/trips/")) return city.live;
    switch (path) {
      case "/lrt/stations":
        return collection(
          (["alpha", "beta", "gamma"] as const).map((key, order) =>
            point(PLACES[key], {
              name: `${key[0].toUpperCase()}${key.slice(1)} Station`,
              line: "RED",
              order,
            })
          )
        );
      case "/lrt/tracks":
        return collection([
          {
            type: "Feature",
            geometry: { type: "LineString", coordinates: [PLACES.alpha, PLACES.gamma] },
            properties: { line: "RED" },
          },
        ]);
      case "/shapes/S1":
        return { coordinates: [PLACES.alpha, PLACES.gamma], distances: [0, 2226] };
      case "/stops":
        return collection([
          point(at(51.05), {
            stop_id: "S", stop_name: "Centre St @ 16 Av", stop_code: "1234", routes: ["9"],
          }),
        ]);
      case "/vehicles/ctrains":
        return { vehicles: [vehicle("t1", false, PLACES.beta)] };
      case "/vehicles/buses":
        return { vehicles: [vehicle("b1", true, at(51.047))] };
      case "/health":
        return { live: { buses: !url.pathname.startsWith("/api/vancouver/"), alerts: true } };
      case "/alerts":
        return { alerts: city.alerts };
      case "/reliability":
        return {
          routes: [
            { route_short_name: "9", on_time_percent: 71, late_percent: 25, average_delay_seconds: 190 },
          ],
        };
      case "/geocode":
        return {
          results: [
            { name: "Work Tower", place_name: "1 Test Av", coordinates: PLACES.work, type: "place" },
          ],
        };
      case "/timetable":
        return {
          valid_until: now + 2 * 86400,
          services: [
            { route_short_name: "201", line: "Red", vehicle_type: "CTrain", color: "#DC143C", headsign: "Offline Gamma" },
          ],
          departures: Array.from({ length: 40 }, (_, i) => [now + (i + 1) * 900, 0]),
        };
      case "/commute/options":
        return {
          options: [
            { way: { time: "09:00", rides: [{ from_stop: "A", to_stop: "C" }], walks: [180, 120] }, journey },
          ],
        };
      case "/commute/next":
        return {
          direction: "work", target: now + 3600, outdated: false, journey, cancelled: null,
          alerts: [{ id: "9", title: "Delays", description: "Expect delays.", routes: ["201"] }],
        };
      case "/trip/plan":
        return { success: true, source: "transit_api", routes: planned(url.searchParams) };
      case "/directions/simple":
        if (url.searchParams.get("mode") !== "cycling") return { success: false, error: "No route found" };
        return {
          success: true, mode: "cycling", duration: 1500, distance: 6000, steps: [],
          geometry: { type: "LineString", coordinates: [[START.lng, START.lat], PLACES.work] },
        };
    }
    return null;
  };

  await context.route(/\/api\//, async (route) => {
    const url = new URL(route.request().url());
    city.calls.push(url);
    if (route.request().method() === "POST") {
      const path = url.pathname.replace(/^\/api\/\w+/, "");
      (city.posts[path] ??= []).push(route.request().postDataJSON());
    }
    const body = answer(url);
    await (body ? route.fulfill({ json: body }) : route.fulfill({ status: 404, json: {} }));
  });
  await context.route(/mapbox\.com/, (route) =>
    route.request().url().includes("/styles/v1/")
      ? route.fulfill({
          json: {
            version: 8,
            sources: {},
            glyphs: "https://api.mapbox.com/fonts/v1/test/{fontstack}/{range}.pbf",
            layers: [{ id: "bg", type: "background", paint: { "background-color": "#ccd" } }],
          },
        })
      : route.fulfill({ status: 204 })
  );
  return city;
}

export const test = base.extend<{ city: City; crashes: string[] }>({
  city: [async ({ context }, provide) => provide(await build(context)), { auto: true }],
  /** Every test fails if the page throws. */
  crashes: [
    async ({ page }, provide) => {
      const crashes: string[] = [];
      page.on("pageerror", (error) => crashes.push(error.message));
      await provide(crashes);
      expect(crashes).toEqual([]);
    },
    { auto: true },
  ],
});

export async function openMap(page: Page, hash = "") {
  await page.goto(`/${hash}`);
  await expect(page.getByRole("button", { name: "Show live trains" })).toBeVisible({
    timeout: 30_000,
  });
}

export { expect };
