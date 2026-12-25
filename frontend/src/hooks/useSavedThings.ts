import { useCallback, useEffect } from "react";
import { useAlerts, useStations } from "@/hooks/queries";
import { notify } from "@/lib/notify";
import { getStop, getTimetable } from "@/services/api";
import { useMapStore } from "@/stores/useMapStore";
import { stopKey, useSavedStore, useTimetableStore, type SavedStop } from "@/stores/useSavedStore";
import { t } from "@/lib/i18n";

const REFRESH_AFTER_MS = 12 * 3600 * 1000;

/** Keep the next days' timetables of saved stops on the device. */
export function useOfflineTimetables() {
  const stops = useSavedStore((s) => s.stops);
  useEffect(() => {
    const { tables, keep, prune } = useTimetableStore.getState();
    prune(stops.map(stopKey));
    const refresh = async () => {
      for (const stop of stops) {
        const saved = tables[stopKey(stop)];
        if (saved && Date.now() - saved.savedAt < REFRESH_AFTER_MS) continue;
        try {
          keep(stopKey(stop), await getTimetable(stop));
        } catch {
          return; // offline, or no room; what is already saved still stands
        }
      }
    };
    void refresh();
  }, [stops]);
}

/** Say so when something happens to a route the rider asked to hear about. */
export function useRouteAlerts() {
  const routes = useSavedStore((s) => s.routes);
  const { data: alerts } = useAlerts();
  useEffect(() => {
    if (!alerts) return;
    const { seenAlerts, markAlertsSeen } = useSavedStore.getState();
    const watched = new Set(routes.map((r) => r.route));
    const relevant = alerts.filter((a) => a.routes.some((r) => watched.has(r)));
    const fresh = relevant.filter((a) => !seenAlerts.includes(a.id));
    if (fresh.length || seenAlerts.length > relevant.length) {
      markAlertsSeen(relevant.map((a) => a.id));
    }
    // The server sends these itself, whether or not the app is open.
    if (useSavedStore.getState().push.on) return;
    for (const alert of fresh) {
      const affected = alert.routes.filter((r) => watched.has(r)).join(", ");
      void notify(t("Route {routes}: {title}", { routes: affected, title: alert.title }), alert.description, alert.id);
    }
  }, [alerts, routes]);
}

export function useOpenSavedStop() {
  const { data: stations } = useStations();
  const { setSelectedStation, setSelectedStop, setMobileView } = useMapStore();
  return useCallback(
    async (stop: SavedStop) => {
      if (stop.kind === "station") {
        const found = stations?.find((s) => s.name === stop.id);
        if (found) setSelectedStation(found);
        return;
      }
      const fallback = { id: stop.id, name: stop.name, code: stop.id, coords: stop.coords, routes: [] };
      setSelectedStop(await getStop(stop.id).catch(() => fallback));
      setMobileView("map");
    },
    [stations, setSelectedStation, setSelectedStop, setMobileView]
  );
}
