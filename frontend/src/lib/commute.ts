import { fromCityTime, toCityTime } from "@/lib/city";
import type { CommutePlan, Direction } from "@/services/api";
import type { RequestedTrip } from "@/stores/useMapStore";
import { useSavedStore, type Commute } from "@/stores/useSavedStore";
import type { Place } from "@/types";

/** Changes when either address does. */
export const placesKey = (home: Place, work: Place) =>
  JSON.stringify([home.coordinates, work.coordinates]);

/** What the server is told: which stops and when, not where. */
export function planOf(commute: Commute | null): CommutePlan | null {
  if (!commute || (!commute.work && !commute.home)) return null;
  const { days, work, home } = commute;
  return { days, work, home };
}

/**
 * The commute as a trip for the planner, or null if it isn't set up. `target`
 * is when to be there, or to set off; today's unless given.
 */
export function commuteTrip(direction: Direction, target?: number): RequestedTrip | null {
  const { home, work, commute } = useSavedStore.getState();
  if (!home || !work) return null;
  const ends = direction === "work" ? { from: home, to: work } : { from: work, to: home };
  const clock = direction === "work" ? commute?.workBy : commute?.homeAt;
  const today = clock && fromCityTime(`${toCityTime(new Date()).slice(0, 10)}T${clock}`);
  const time = target ?? (today ? today.getTime() / 1000 : 0);
  if (time * 1000 <= Date.now()) return { ...ends, mode: "transit", timeMode: "now" };
  return { ...ends, mode: "transit", timeMode: direction === "work" ? "arrive" : "leave", time };
}
