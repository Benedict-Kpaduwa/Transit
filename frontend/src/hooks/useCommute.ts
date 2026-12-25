import { useEffect, useMemo, useRef } from "react";
import { useNextCommute } from "@/hooks/queries";
import { placesKey, planOf } from "@/lib/commute";
import { getCommuteOptions } from "@/services/api";
import { useSavedStore } from "@/stores/useSavedStore";

/** The next trip of the rider's commute, as things stand. */
export function useCommute() {
  const commute = useSavedStore((s) => s.commute);
  const plan = useMemo(() => planOf(commute), [commute]);
  return { commute, plan, next: useNextCommute(plan) };
}

/** Work the commute out again when an address changes or a stop disappears. */
export function useCommuteUpkeep() {
  const { commute, next } = useCommute();
  const { home, work, setCommute } = useSavedStore();
  const tried = useRef("");
  const outdated = !!next.data?.outdated;

  useEffect(() => {
    if (!commute || !home || !work) return;
    const places = placesKey(home, work);
    if (commute.places === places && !outdated) return;
    const attempt = JSON.stringify([places, commute]);
    if (tried.current === attempt) return;
    tried.current = attempt;
    const { days, workBy, homeAt } = commute;
    const [from, to] = [home.coordinates, work.coordinates];
    Promise.all([
      getCommuteOptions({ direction: "work", origin: from, destination: to, days, time: workBy }),
      getCommuteOptions({ direction: "home", origin: to, destination: from, days, time: homeAt }),
    ])
      .then(([there, back]) => {
        // It may have been edited while we were asking.
        if (useSavedStore.getState().commute !== commute) return;
        setCommute({ ...commute, places, work: there[0]?.way ?? null, home: back[0]?.way ?? null });
      })
      .catch(() => {
        tried.current = ""; // next time something changes
      });
  }, [commute, home, work, outdated, setCommute]);
}
