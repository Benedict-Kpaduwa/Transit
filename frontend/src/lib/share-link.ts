import type { TimeMode, TravelMode } from "@/hooks/useTripPlanner";
import { linkCity } from "@/lib/city";
import type { Direction } from "@/services/api";
import type { Place } from "@/types";

/**
 * What a link opens. Kept after the "#", which browsers don't send to the
 * server, so nobody's destinations end up in an access log.
 */
export type SharedView =
  | { kind: "station"; name: string }
  | { kind: "stop"; id: string }
  /** From a notification: the reader's own commute. Means nothing to anyone else. */
  | { kind: "commute"; direction: Direction }
  | {
      kind: "trip";
      /** Left out when it was the sender's own location. */
      from?: Place;
      to: Place;
      mode: TravelMode;
      timeMode: TimeMode;
      time?: number;
    };

const OTHER_MODES = ["driving", "walking", "cycling", "park-ride"] as const;

const round = (value: number) => Number(value.toFixed(5));
const writePlace = ({ name, coordinates: [lng, lat] }: Place) =>
  `${round(lat)},${round(lng)},${name}`;

function readPlace(text: string | null): Place | undefined {
  const match = text?.match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(.+)$/s);
  if (!match) return undefined;
  const [lat, lng] = [Number(match[1]), Number(match[2])];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { name: match[3].slice(0, 200), coordinates: [lng, lat] };
}

export function writeHash(view: SharedView | null): string {
  if (!view) return "";
  const params = new URLSearchParams();
  if (view.kind === "station") params.set("station", view.name);
  else if (view.kind === "stop") params.set("stop", view.id);
  else if (view.kind === "commute") params.set("commute", view.direction);
  else {
    if (view.from) params.set("from", writePlace(view.from));
    params.set("to", writePlace(view.to));
    if (view.mode !== "transit") params.set("mode", view.mode);
    if (view.timeMode !== "now" && view.time) params.set(view.timeMode, String(view.time));
  }
  if (linkCity) params.set("city", linkCity);
  return `#${params}`;
}

export function readHash(hash: string): SharedView | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const station = params.get("station");
  if (station) return { kind: "station", name: station };
  const stop = params.get("stop");
  if (stop) return { kind: "stop", id: stop };
  const direction = params.get("commute");
  if (direction === "work" || direction === "home") return { kind: "commute", direction };
  const to = readPlace(params.get("to"));
  if (!to) return null;
  const mode = params.get("mode");
  const timeMode = (["leave", "arrive"] as const).find((m) => /^\d{9,11}$/.test(params.get(m) ?? ""));
  return {
    kind: "trip",
    from: readPlace(params.get("from")),
    to,
    mode: OTHER_MODES.find((m) => m === mode) ?? "transit",
    timeMode: timeMode ?? "now",
    time: timeMode ? Number(params.get(timeMode)) : undefined,
  };
}

export const linkTo = (view: SharedView) =>
  `${window.location.origin}${window.location.pathname}${writeHash(view)}`;
