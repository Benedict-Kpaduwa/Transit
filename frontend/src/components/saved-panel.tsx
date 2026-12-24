import { useState } from "react";
import {
  AlertTriangle,
  Briefcase,
  Bus,
  Home,
  Loader2,
  Pencil,
  Train,
  WifiOff,
  X,
} from "lucide-react";
import DepartureRow from "@/components/departure-row";
import OfflineTimes from "@/components/offline-times";
import { useAlerts, useGeocode, useStationArrivals, useStopArrivals } from "@/hooks/queries";
import { useDebounce } from "@/hooks/useDebounce";
import { useOpenSavedStop } from "@/hooks/useSavedThings";
import { useMapStore } from "@/stores/useMapStore";
import { useSavedStore, type SavedStop } from "@/stores/useSavedStore";

const SLOTS = [
  { slot: "home", label: "Home", icon: Home },
  { slot: "work", label: "Work", icon: Briefcase },
] as const;

/** Type an address, pick it, done. */
function PlaceEditor({ slot, onDone }: { slot: "home" | "work"; onDone: () => void }) {
  const [text, setText] = useState("");
  const query = useDebounce(text, 300);
  const { data: results, isFetching, isError } = useGeocode(query, true);
  const current = useSavedStore((s) => s[slot]);
  const setPlace = useSavedStore((s) => s.setPlace);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!results?.length) return;
        setPlace(slot, { name: results[0].name, coordinates: results[0].coordinates });
        onDone();
      }}
      className="rounded-xl border border-zinc-500/30 p-2"
    >
      <div className="flex items-center gap-1">
        <input
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={`Address for ${slot}`}
          placeholder={current?.name ?? `Where is ${slot}?`}
          className="min-w-0 flex-1 rounded-lg bg-zinc-500/10 px-2.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/60"
        />
        <button type="button" onClick={onDone} className="p-2 text-zinc-600 dark:text-zinc-400" aria-label="Cancel">
          <X className="size-4" />
        </button>
      </div>
      {query.trim().length >= 2 && (
        <ul className="mt-1">
          {results?.slice(0, 5).map((r, i) => (
            <li key={`${r.place_name}-${i}`}>
              <button
                type="button"
                onClick={() => {
                  setPlace(slot, { name: r.name, coordinates: r.coordinates });
                  onDone();
                }}
                className="w-full rounded-lg px-2 py-1.5 text-left text-xs hover:bg-zinc-500/15"
              >
                <span className="block truncate font-medium">{r.name}</span>
                <span className="block truncate text-zinc-600 dark:text-zinc-400">{r.place_name}</span>
              </button>
            </li>
          ))}
          {!results?.length && (
            <li className="px-2 py-1.5 text-xs text-zinc-600 dark:text-zinc-400">
              {isError ? "Search is unavailable" : isFetching ? "Searching…" : "No matches"}
            </li>
          )}
        </ul>
      )}
      {current && (
        <button
          type="button"
          onClick={() => {
            setPlace(slot, null);
            onDone();
          }}
          className="mt-1 px-2 text-xs text-red-500"
        >
          Remove {slot}
        </button>
      )}
    </form>
  );
}

function StopDepartures({ stop }: { stop: SavedStop }) {
  const station = useStationArrivals(stop.kind === "station" ? stop.id : null);
  const single = useStopArrivals(stop.kind === "stop" ? stop.id : null);
  const { data, isLoading, isError } = stop.kind === "station" ? station : single;
  const trackArrival = useMapStore((s) => s.trackArrival);
  if (isError && !data) return <OfflineTimes stop={stop} limit={3} />;
  if (isLoading) return <Loader2 className="mx-2 my-1 size-3.5 animate-spin text-zinc-600 dark:text-zinc-400" />;
  if (!data?.length) {
    return <p className="px-2 py-1 text-xs text-zinc-600 dark:text-zinc-400">No departures in the next 3 hours</p>;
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
        <div className="grid grid-cols-2 gap-2">
          {SLOTS.map(({ slot, label, icon: Icon }) => {
            const place = places[slot];
            return (
              <div key={slot} className="flex rounded-xl bg-zinc-500/10">
                <button
                  onClick={() => (place ? getDirectionsTo(place) : setEditing(slot))}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2.5 text-left hover:bg-zinc-500/10"
                >
                  <Icon className="size-4 shrink-0 text-blue-500" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block truncate text-[11px] text-zinc-600 dark:text-zinc-400">
                      {place?.name ?? "Set address"}
                    </span>
                  </span>
                </button>
                {place && (
                  <button
                    onClick={() => setEditing(slot)}
                    className="px-2 text-zinc-600 dark:text-zinc-400"
                    aria-label={`Change ${slot}`}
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
              className="p-2 text-zinc-600 dark:text-zinc-400 hover:text-red-500"
              aria-label={`Remove ${stop.name} from saved`}
            >
              <X className="size-3" />
            </button>
          </div>
          <StopDepartures stop={stop} />
        </div>
      ))}
      {!stops.length && (
        <p className="px-2 text-xs text-zinc-600 dark:text-zinc-400">
          Tap the star on a station or stop to keep it here, with its timetable for when
          you're offline.
        </p>
      )}

      {routes.length > 0 && (
        <ul className="space-y-1 border-t border-zinc-500/20 pt-2" aria-label="Route alerts">
          {routes.map((r) => {
            const affecting = alerts?.filter((a) => a.routes.includes(r.route)) ?? [];
            return (
              <li key={r.route} className="flex items-center gap-2 px-2 text-xs">
                <span
                  className="rounded px-1.5 py-0.5 font-bold text-white"
                  style={{ backgroundColor: r.color }}
                >
                  {r.label}
                </span>
                {affecting.length ? (
                  <span className="flex min-w-0 flex-1 items-center gap-1 text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="size-3.5 shrink-0" />
                    <span className="truncate">{affecting.map((a) => a.title).join(", ")}</span>
                  </span>
                ) : (
                  <span className="flex flex-1 items-center gap-1 text-zinc-600 dark:text-zinc-400">
                    {alerts ? "No alerts" : <><WifiOff className="size-3" /> Unknown</>}
                  </span>
                )}
                <button
                  onClick={() => toggleRoute(r)}
                  className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-red-500"
                  aria-label={`Stop alerts for ${r.label}`}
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
