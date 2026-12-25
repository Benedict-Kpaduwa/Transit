import Loading from "@/components/shared/loading";
import RouteBadge from "@/components/shared/route-badge";
import { useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  Bus,
  Home,
  Pencil,
  Train,
  WifiOff,
  X,
} from "lucide-react";
import DepartureRow from "@/components/departure-row";
import OfflineTimes from "@/components/offline-times";
import PlaceEditor from "@/components/place-editor";
import { useAlerts, useStationArrivals, useStopArrivals } from "@/hooks/queries";
import { useOpenSavedStop } from "@/hooks/useSavedThings";
import { useMapStore } from "@/stores/useMapStore";
import { useSavedStore, type SavedStop } from "@/stores/useSavedStore";
import { t } from "@/lib/i18n";

const SLOTS = [
  { slot: "home", label: t("Home"), icon: Home },
  { slot: "work", label: t("Work"), icon: Briefcase },
] as const;

function StopDepartures({ stop }: { stop: SavedStop }) {
  const station = useStationArrivals(stop.kind === "station" ? stop.id : null);
  const single = useStopArrivals(stop.kind === "stop" ? stop.id : null);
  const { data, isLoading, isError } = stop.kind === "station" ? station : single;
  const trackArrival = useMapStore((s) => s.trackArrival);
  if (isError && !data) return <OfflineTimes stop={stop} limit={3} />;
  if (isLoading) return <Loading label={t("Loading departures")} className="mx-2 my-1" />;
  if (!data?.length) {
    return <p className="px-2 py-1 text-xs text-zinc-600 dark:text-zinc-400">{t("No departures in the next 3 hours")}</p>;
  }
  return data
    .slice(0, 3)
    .map((a) => (
      <DepartureRow
        key={`${a.trip_id}-${a.stop_id}-${a.arrival_timestamp}`}
        arrival={a}
        onClick={() => trackArrival(a)}
      />
    ));
}

/** Home, work, saved stops with their next departures, and watched routes. */
export default function SavedPanel() {
  const { stops, routes, toggleStop, toggleRoute, ...places } = useSavedStore();
  const [editing, setEditing] = useState<"home" | "work" | null>(null);
  const getDirectionsTo = useMapStore((s) => s.getDirectionsTo);
  const openStop = useOpenSavedStop();
  const { data: alerts } = useAlerts();

  return (
    <div className="space-y-2 p-2">
      {editing ? (
        <PlaceEditor slot={editing} onDone={() => setEditing(null)} />
      ) : (
        <div className="grid grid-cols-2 gap-2 narrow:grid-cols-1">
          {SLOTS.map(({ slot, label, icon: Icon }) => {
            const place = places[slot];
            return (
              <div key={slot} className="flex rounded-xl bg-zinc-500/10">
                <button
                  data-opens={place ? undefined : `place-${slot}`}
                  onClick={() => (place ? getDirectionsTo(place) : setEditing(slot))}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2.5 text-left hover:bg-zinc-500/10"
                >
                  <Icon className="size-4 shrink-0 text-blue-500" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400">
                      {place?.name ?? t("Set address")}
                    </span>
                  </span>
                </button>
                {place && (
                  <button
                    onClick={() => setEditing(slot)}
                    data-opens={`place-${slot}`}
                    className="px-2.5 text-zinc-600 dark:text-zinc-400"
                    aria-label={slot === "home" ? t("Change home") : t("Change work")}
                  >
                    <Pencil className="size-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {stops.map((stop) => (
        <div key={`${stop.kind}:${stop.id}`}>
          <div className="flex items-center">
            <button
              onClick={() => openStop(stop)}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs font-medium hover:bg-zinc-500/15"
            >
              {stop.kind === "station" ? (
                <Train className="size-3.5 shrink-0 text-blue-500" />
              ) : (
                <Bus className="size-3.5 shrink-0 text-green-600" />
              )}
              <span className="truncate">{stop.name}</span>
            </button>
            <button
              onClick={() => toggleStop(stop)}
              className="p-2.5 text-zinc-600 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-400"
              aria-label={t("Remove {stop} from saved", { stop: stop.name })}
            >
              <X className="size-3" />
            </button>
          </div>
          <StopDepartures stop={stop} />
        </div>
      ))}
      {!stops.length && (
        <p className="px-2 text-xs text-zinc-600 dark:text-zinc-400">
          {t("Tap the star on a station or stop to keep it here, with its timetable for when you're offline.")}
        </p>
      )}

      {routes.length > 0 && (
        <ul className="space-y-1 border-t border-zinc-500/20 pt-2" aria-label={t("Route alerts")}>
          {routes.map((r) => {
            const affecting = alerts?.filter((a) => a.routes.includes(r.route)) ?? [];
            return (
              <li key={r.route} className="flex items-center gap-2 px-2 text-xs">
                <RouteBadge color={r.color}>{r.label}</RouteBadge>
                {affecting.length ? (
                  <span className="flex min-w-0 flex-1 items-center gap-1 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="size-3.5 shrink-0" />
                    <span className="truncate">{affecting.map((a) => a.title).join(", ")}</span>
                  </span>
                ) : (
                  <span className="flex flex-1 items-center gap-1 text-zinc-600 dark:text-zinc-400">
                    {alerts ? t("No alerts") : <><WifiOff className="size-3" /> {t("Unknown")}</>}
                  </span>
                )}
                <button
                  onClick={() => toggleRoute(r)}
                  className="p-2.5 text-zinc-600 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-400"
                  aria-label={t("Stop alerts for {route}", { route: t(r.label) })}
                >
                  <X className="size-3" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
