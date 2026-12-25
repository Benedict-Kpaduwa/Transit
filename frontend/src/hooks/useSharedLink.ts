import { useEffect, useRef } from "react";
import { useStations } from "@/hooks/queries";
import { CITIES, CITY, cityOfLink } from "@/lib/city";
import { commuteTrip } from "@/lib/commute";
import { readHash, writeHash, type SharedView } from "@/lib/share-link";
import { getStop } from "@/services/api";
import { useMapStore } from "@/stores/useMapStore";

/** Open whatever the address bar points at, now and when it changes. */
export function useOpenLink() {
  const { data } = useStations();
  const opened = useRef(false);

  useEffect(() => {
    if (!data) return;
    const open = async () => {
      // Pasted into this tab, but about somewhere else.
      const city = cityOfLink(window.location.hash);
      if (city && city !== CITY.id && CITIES.some((c) => c.id === city)) {
        window.location.reload();
        return;
      }
      const view = readHash(window.location.hash);
      const { setSelectedStation, setSelectedStop, openTrip } = useMapStore.getState();
      if (view?.kind === "station") {
        const station = data.find((s) => s.name === view.name);
        if (station) setSelectedStation(station);
      } else if (view?.kind === "stop") {
        try {
          setSelectedStop(await getStop(view.id));
        } catch {
          // Stops come and go with the schedule; the map is still useful.
        }
      } else if (view?.kind === "commute") {
        const trip = commuteTrip(view.direction);
        if (trip) openTrip(trip);
      } else if (view) {
        openTrip(view);
      }
    };
    if (!opened.current) {
      opened.current = true;
      void open();
    }
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [data]);
}

/** Keep the address bar in step, so that copying it shares what's on screen. */
export function useWriteLink(view: SharedView | null) {
  const hash = writeHash(view);
  const first = useRef(true);
  useEffect(() => {
    // On arrival the view hasn't been opened yet; don't wipe out the link.
    if (first.current) {
      first.current = false;
      if (!hash) return;
    }
    if (hash === window.location.hash) return;
    const { pathname, search } = window.location;
    window.history.replaceState(null, "", `${pathname}${search}${hash}`); // raises no hashchange
  }, [hash]);
}
