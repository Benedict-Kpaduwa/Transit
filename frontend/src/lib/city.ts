import cities from "../../../cities.json" with { type: "json" };
import type { LngLat } from "@/types";
import { t } from "@/lib/i18n";

/**
 * The city on screen. It is settled once, before anything is drawn: changing
 * it reloads the page, so nothing from one city can linger in another.
 */

export interface Line {
  /** "Red", as on a badge. */
  name: string;
  /** "Red Line", as in a sentence. */
  label: string;
  route: string;
  color: string;
}

export interface City {
  id: string;
  name: string;
  region: string;
  agency: string;
  timezone: string;
  /**
   * Alberta and BC stopped changing their clocks in 2026. Devices that haven't
   * been updated since still do, and would show every time an hour out.
   */
  fixed_clock?: { since: string; utc_offset: number };
  center: LngLat;
  /** west, south, east, north */
  bounds: [number, number, number, number];
  /** What people there call their trains: "CTrain", "Métro". */
  rail: string;
  lines: Line[];
}

const ALL = cities as unknown as City[];
/** Links and saved things from before there were other cities are this one's. */
const FIRST = ALL[0].id;
const inBrowser = typeof window !== "undefined";

/** The cities this server runs. deploy/start.py names them in index.html. */
function running(): City[] {
  const named = inBrowser
    ? document.querySelector<HTMLMetaElement>('meta[name="cities"]')?.content.split(" ")
    : undefined;
  const found = ALL.filter((c) => named?.includes(c.id));
  return found.length ? found : ALL;
}

export const CITIES = running();

/** The city a link is about, or null if the address holds no link. */
export function cityOfLink(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  // The reader's own things, wherever they are: the home screen's shortcuts.
  if (["commute", "alerts"].some((key) => params.has(key))) return params.get("city");
  if (!["station", "stop", "to"].some((key) => params.has(key))) return null;
  return params.get("city") ?? FIRST;
}

const remembered = (storage: "sessionStorage" | "localStorage") => {
  try {
    return window[storage].getItem("city");
  } catch {
    return null; // storage can be switched off
  }
};

function choose(): City {
  const running = (id: string | null) => CITIES.find((c) => c.id === id);
  if (!inBrowser) return CITIES[0];
  return (
    running(cityOfLink(window.location.hash)) ??
    running(remembered("sessionStorage")) ??
    running(remembered("localStorage")) ??
    // A first visit: a city that keeps the same time is a good guess.
    CITIES.find((c) => c.timezone === Intl.DateTimeFormat().resolvedOptions().timeZone) ??
    CITIES[0]
  );
}

export const CITY = choose();
/** What its trains are called, in the reader's language: "CTrain", "Subway". */
export const RAIL = t(CITY.rail);

if (inBrowser) {
  document.title = t("{city} Transit", { city: CITY.name });
  try {
    // For this tab only: opening a friend's link doesn't move you there.
    sessionStorage.setItem("city", CITY.id);
  } catch {
    // The choice just won't survive a reload.
  }
}

export function switchCity(id: string) {
  try {
    sessionStorage.setItem("city", id);
    localStorage.setItem("city", id);
  } catch {
    return;
  }
  window.history.replaceState(null, "", window.location.pathname);
  window.location.reload();
}

/** Where this city's things are kept in the browser. */
export const storageKey = (name: string) => (CITY.id === FIRST ? name : `${name}:${CITY.id}`);

/** For links: said only when it isn't the original city. */
export const linkCity = CITY.id === FIRST ? undefined : CITY.id;

export const cityAt = (lng: number, lat: number) =>
  CITIES.find(({ bounds: [w, s, e, n] }) => lng > w && lng < e && lat > s && lat < n);

export const lineNamed = (name: string | null | undefined) =>
  CITY.lines.find((l) => l.name.toUpperCase() === name?.toUpperCase());

/* ---- The city's clock, which may not be this device's ---------------- */

const clockIn = (timeZone: string) => new Intl.DateTimeFormat("en-CA", {
  timeZone,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/** The time zone to show a moment in. */
export function zoneAt(date: Date, { timezone, fixed_clock }: Pick<City, "timezone" | "fixed_clock"> = CITY): string {
  if (!fixed_clock || date.getTime() < Date.parse(fixed_clock.since)) return timezone;
  // These names count the other way round: Etc/GMT+6 is six hours behind.
  return `Etc/GMT+${-fixed_clock.utc_offset}`;
}

/** "2026-12-24T17:05", for a datetime-local input. */
export function toCityTime(date: Date): string {
  const part = Object.fromEntries(clockIn(zoneAt(date)).formatToParts(date).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}T${part.hour}:${part.minute}`;
}

export function fromCityTime(text: string): Date {
  const wanted = Date.parse(`${text}Z`);
  const shift = (at: number) => Date.parse(`${toCityTime(new Date(at))}Z`) - at;
  // Twice, because the first guess can fall on the other side of a clock change.
  const guess = wanted - shift(wanted);
  return new Date(wanted - shift(Math.floor(guess / 60_000) * 60_000));
}
