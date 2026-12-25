import { expect, test } from "@playwright/test";
import {
  advance,
  describe as guidanceFor,
  startProgress,
  type Progress,
  type Situation,
} from "../src/lib/guidance";
import { cityOfLink, fromCityTime, toCityTime, zoneAt } from "../src/lib/city";
import { inkOn, luminance } from "../src/lib/ink";
import { readHash, writeHash } from "../src/lib/share-link";
import { sunPosition } from "../src/lib/sun";
import { TrackPath } from "../src/lib/track-path";
import type { TripRoute } from "../src/services/api";
import cities from "../../cities.json" with { type: "json" };
import { LANGUAGES, translate } from "../src/lib/i18n";
import { liveTrip, PLACES, plannedTrip, rideAndTrain, START } from "./fake-city";
import { sentences, sourceFiles, untranslated } from "./visible-text";

const NOW = 1_800_000_000;
const BOARD = NOW + 600;
const coords = ([lng, lat]: [number, number]) => ({ lng, lat });

function rider(options: { delay?: number; blind?: boolean; route?: TripRoute; from?: typeof START } = {}) {
  const route = options.route ?? plannedTrip(NOW);
  let progress: Progress = startProgress(options.blind ? null : options.from ?? START);
  return {
    /** Where they are, at a time in seconds after NOW. */
    at(seconds: number, place: [number, number] | null, change: Partial<Situation> = {}) {
      const now = NOW + seconds;
      const s: Situation = {
        route,
        now,
        location: options.blind || !place ? null : coords(place),
        live: { T1: liveTrip(route, now, options.delay) },
        ...change,
      };
      for (let i = 0; i < 4; i++) progress = advance(progress, s);
      return guidanceFor(progress, s);
    },
  };
}
const start: [number, number] = [START.lng, START.lat];
/** Two kilometres short of Alpha. */
const SUBURB: [number, number] = [-114.07, 51.0225];

test("a whole trip, door to door", () => {
  const r = rider();
  expect(r.at(0, start)).toMatchObject({ phase: "leave", headline: "Leave in 7 min", urgency: "calm" });
  expect(r.at(200, start)).toMatchObject({ urgency: "soon", alertKey: "leave-soon" });
  expect(r.at(400, start).headline).toBe("Leave now");
  expect(r.at(450, [-114.07, 51.0411]).phase).toBe("walk");
  expect(r.at(490, PLACES.alpha).headline).toBe("Your Red Line train is 1 min away");
  // Stepping aboard: it has "left", but they're still beside the platform.
  expect(r.at(605, PLACES.alpha).phase).toBe("wait");
  expect(r.at(660, [-114.07, 51.045])).toMatchObject({ phase: "ride", headline: "Stay on for 2 stops" });
  expect(r.at(800, [-114.07, 51.054])).toMatchObject({
    headline: "Get off at the next stop",
    alertKey: "alight:1",
  });
  expect(r.at(950, [-114.07, 51.061]).headline).toBe("Get off here: Gamma Station");
  expect(r.at(970, PLACES.gamma).phase).toBe("walk");
  expect(r.at(1080, PLACES.work).phase).toBe("arrived");
});

test("a late train means leaving later", () => {
  expect(rider({ delay: 300 }).at(0, start).headline).toBe("Leave in 12 min");
});

test("missing the train is noticed, whether at the stop or still walking", () => {
  const waiting = rider();
  waiting.at(500, PLACES.alpha);
  expect(waiting.at(720, PLACES.alpha)).toMatchObject({
    phase: "problem",
    headline: "The Red Line train has left",
  });
  const late = rider();
  late.at(450, [-114.07, 51.041]);
  // Two kilometres away with two minutes to go.
  expect(late.at(480, [-114.07, 51.022]).headline).toBe("You'll probably miss the Red Line train");
});

test("a cancelled train is a problem straight away", () => {
  const route = plannedTrip(NOW);
  const live = { T1: { ...liveTrip(route, NOW), cancelled: true } };
  expect(rider().at(0, start, { live }).headline).toBe("The Red Line train is cancelled");
});

test("riding past the stop is noticed", () => {
  const r = rider();
  r.at(500, PLACES.alpha);
  r.at(700, [-114.07, 51.048]);
  expect(r.at(1010, [-114.07, 51.07]).headline).toBe("You may have passed your stop");
});

test("without a location it goes by the clock", () => {
  const r = rider({ blind: true });
  expect(r.at(0, null).phase).toBe("leave");
  expect(r.at(560, null).phase).toBe("wait");
  expect(r.at(700, null).phase).toBe("ride");
  expect(r.at(970, null).phase).toBe("walk");
  expect(r.at(1200, null).phase).toBe("arrived");
});

test("without live data it falls back to the timetable", () => {
  const g = rider().at(490, PLACES.alpha, { live: {} });
  expect(g).toMatchObject({ phase: "wait", realtime: false });
  expect(BOARD).toBeGreaterThan(NOW + 490);
});

test("driving to the station allows for parking", () => {
  const r = rider({ route: rideAndTrain(NOW, "drive"), from: coords(SUBURB) });
  // 240 s of road and 240 s of parking before a train at 600 s, and some in hand.
  expect(r.at(-120, SUBURB).headline).toBe("Leave in 3 min");
  expect(r.at(30, SUBURB).headline).toBe("Leave now");
  expect(r.at(150, [-114.07, 51.03])).toMatchObject({
    phase: "walk", // on the way, whatever the way is
    headline: "Drive to Alpha park and ride",
  });
  // Anywhere in the lot counts as there.
  expect(r.at(300, [-114.0715, 51.0425]).phase).toBe("wait");
});

test("a drive that can no longer make the train says so", () => {
  const r = rider({ route: rideAndTrain(NOW, "drive"), from: coords(SUBURB) });
  r.at(200, SUBURB);
  expect(r.at(560, SUBURB).headline).toBe("You'll probably miss the Red Line train");
});

test("links survive a round trip, and bad ones are ignored", () => {
  const trip = {
    kind: "trip" as const,
    from: { name: "Home, sweet & home", coordinates: [-114.1, 51.1] as [number, number] },
    to: { name: "Work", coordinates: PLACES.work },
    mode: "walking" as const,
    timeMode: "arrive" as const,
    time: NOW,
  };
  expect(readHash(writeHash(trip))).toEqual(trip);
  expect(readHash(writeHash({ kind: "station", name: "SAIT/AUArts" }))).toEqual({
    kind: "station",
    name: "SAIT/AUArts",
  });
  for (const bad of ["", "#", "#to=nonsense", "#to=999,1,Nowhere", "#foo=bar"]) {
    expect(readHash(bad)).toBeNull();
  }
});

test("the sun is where it should be over Calgary", () => {
  const noon = sunPosition(new Date("2026-06-21T19:37:00Z"), 51.045, -114.07);
  expect(noon.altitude).toBeCloseTo(62.4, 0);
  expect(Math.abs(noon.azimuth - 180)).toBeLessThan(3);
  expect(sunPosition(new Date("2026-12-22T07:36:00Z"), 51.045, -114.07).altitude).toBeLessThan(-55);
});

test("a track is followed round its corner and past its ends", () => {
  const path = new TrackPath([[-114, 51], [-114, 51.01], [-113.99, 51.01]], [0, 1113, 1813]);
  expect(path.at(556.5).lat).toBeCloseTo(51.005, 4);
  expect(path.heading(500)).toBeCloseTo(0, 0);
  expect(path.heading(1500)).toBeCloseTo(90, 0);
  expect(path.at(-111.3).lat).toBeCloseTo(50.999, 4);
});

test("times are the city's, wherever the device is", () => {
  // Calgary: UTC-7 in winter, UTC-6 in summer. The tests themselves run in any zone.
  expect(toCityTime(new Date("2026-01-15T19:30:00Z"))).toBe("2026-01-15T12:30");
  for (const text of ["2026-01-15T12:30", "2025-07-15T00:05", "2025-03-09T03:00", "2025-11-02T09:00"]) {
    expect(toCityTime(fromCityTime(text))).toBe(text);
  }
  expect(fromCityTime("2025-07-15T00:05").toISOString()).toBe("2025-07-15T06:05:00.000Z");
});

test("Alberta and BC keep one time all year, even on a device that hasn't heard", () => {
  // Whatever time zone rules this machine has.
  expect(toCityTime(new Date("2026-12-25T18:00:00Z"))).toBe("2026-12-25T12:00");
  expect(fromCityTime("2026-12-25T12:00").toISOString()).toBe("2026-12-25T18:00:00.000Z");
  expect(toCityTime(new Date("2026-10-31T18:00:00Z"))).toBe("2026-10-31T12:00");
  expect(zoneAt(new Date("2026-12-25"), cities.find((c) => c.id === "vancouver"))).toBe("Etc/GMT+7");
  expect(zoneAt(new Date("2026-12-25"), cities.find((c) => c.id === "toronto"))).toBe("America/Toronto");
});

test("a link says which city it is about", () => {
  expect(cityOfLink("#commute=work")).toBe(null); // whichever they are in
  expect(cityOfLink("#commute=work&city=toronto")).toBe("toronto");
  expect(cityOfLink("#station=Union+Station&city=toronto")).toBe("toronto");
  // From before there were others.
  expect(cityOfLink("#stop=1234")).toBe("calgary");
  expect(cityOfLink("")).toBeNull();
});

test("lettering can be read on any route's colour", () => {
  const steps = ["00", "33", "66", "99", "cc", "ff"];
  for (const r of steps) for (const g of steps) for (const b of steps) {
    const color = `#${r}${g}${b}`;
    const [dark, light] = [luminance(color), luminance(inkOn(color))].sort((x, y) => x - y);
    expect((light + 0.05) / (dark + 0.05), color).toBeGreaterThanOrEqual(4.5);
  }
  expect(inkOn("#22c55e")).toBe("#000000");
  expect(inkOn("#DC143C")).toBe("#ffffff");
});

test("nothing on screen is left out of translation", () => {
  const meant = [
    /city-picker\.tsx:\d+ Language \/ Langue$/, // in both languages at once
    /splash-screen\.tsx:\d+ @keyframes/, // a style sheet
  ];
  const found = sourceFiles().flatMap(untranslated);
  expect(found.filter((text) => !meant.some((m) => m.test(text)))).toEqual([]);
});

test("every sentence is in every language, with the same blanks", () => {
  const names = cities.flatMap((c) => c.lines.flatMap((l) => [l.label, l.name]));
  const same = /^(West Coast Express|Capital|Metro|Valley|Expo|Millennium|Canada)$/;
  const wanted = new Set([...sourceFiles().flatMap(sentences), ...names.filter((n) => !same.test(n))]);
  const blanks = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const [code, { words }] of Object.entries(LANGUAGES)) {
    if (code === "en") continue;
    expect([...wanted].filter((text) => !(text in words)), `missing from ${code}`).toEqual([]);
    for (const [english, text] of Object.entries(words)) {
      expect(blanks(text), english).toEqual(blanks(english));
    }
  }
  expect(translate("fr", "Leave by {time}", { time: "8 h 05" })).toBe("Partez avant 8 h 05");
});
