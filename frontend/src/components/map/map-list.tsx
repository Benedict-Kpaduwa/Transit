import { useMemo, useRef, useState } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { Bus, List, Train } from "lucide-react";
import type { MapVehicle } from "@/components/map/vehicle-layer";
import RouteBadge from "@/components/shared/route-badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useBusStops } from "@/hooks/queries";
import { CITY, cityAt, RAIL } from "@/lib/city";
import { formatDistance } from "@/lib/format";
import { metersBetween } from "@/lib/track-path";
import { cn, plain } from "@/lib/utils";
import { useMapStore } from "@/stores/useMapStore";
import type { LngLat, Station } from "@/types";
import { plural, t } from "@/lib/i18n";

/** More than this and it's quicker to type part of the name. */
const MOST = 30;

const point = ([lng, lat]: LngLat) => ({ lng, lat });

interface Row {
  key: string;
  name: string;
  detail: string;
  at: LngLat;
  icon: React.ReactNode;
  pick: () => void;
}

function Rows({
  title,
  rows,
  from,
  query,
  empty,
  onPick,
}: {
  title: string;
  rows: Row[];
  from: LngLat;
  query: string;
  empty: string;
  onPick: (row: Row) => void;
}) {
  const found = useMemo(() => {
    const wanted = plain(query.trim());
    return rows
      .filter((row) => plain(`${row.name} ${row.detail}`).includes(wanted))
      .map((row) => ({ ...row, away: metersBetween(point(from), point(row.at)) }))
      .sort((a, b) => a.away - b.away);
  }, [rows, from, query]);

  return (
    <section>
      <h3 className="px-2 text-sm font-semibold text-muted-foreground">
        {title}
        {found.length > 0 && ` (${found.length})`}
      </h3>
      {!found.length && <p className="px-2 py-2 text-sm">{query ? t("No matches") : empty}</p>}
      <ul>
        {found.slice(0, MOST).map((row) => (
          <li key={row.key}>
            <button
              type="button"
              onClick={() => onPick(row)}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left text-sm hover:bg-accent"
            >
              {row.icon}
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{row.name}</span>
                {row.detail && (
                  <span className="block text-xs text-muted-foreground">{row.detail}</span>
                )}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {formatDistance(row.away)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {found.length > MOST && (
        <p className="px-2 py-1 text-xs text-muted-foreground">
          {t("The nearest {n}. Type a name to find others.", { n: MOST })}
        </p>
      )}
    </section>
  );
}

function Contents({
  map,
  stations,
  vehicles,
  onSelectVehicle,
  onPick,
}: Omit<Props, "className"> & { onPick: (row: Row) => void }) {
  const { showLiveTrains, showLiveBuses, toggleLayer, userLocation, setSelectedStation, setSelectedStop } =
    useMapStore();
  const [query, setQuery] = useState("");
  const { data: stops, isError } = useBusStops(true);
  const [from] = useState((): LngLat => {
    if (userLocation && cityAt(userLocation.lng, userLocation.lat)?.id === CITY.id)
      return [userLocation.lng, userLocation.lat];
    const { lng, lat } = map.getCenter();
    return [lng, lat];
  });

  // Held still while it's being read: rows that swap places every few seconds
  // can't be followed by ear or by keyboard.
  const count = (type: MapVehicle["vehicleType"]) => vehicles.some((v) => v.vehicleType === type);
  const kinds = `${count("CTrain")} ${count("Bus")}`;
  const [held, setHeld] = useState({ kinds, vehicles });
  if (held.kinds !== kinds) setHeld({ kinds, vehicles });

  const vehicleRows = useMemo(
    () =>
      held.vehicles.map((v): Row => ({
        key: v.id,
        name: `${v.vehicleType === "Bus" ? t("Bus") : RAIL} ${t(v.label)}`,
        detail: [
          v.headsign && t("to {place}", { place: v.headsign }),
          v.nextStop && t("next stop {stop}", { stop: v.nextStop }),
        ]
          .filter(Boolean)
          .join(", "),
        at: [v.lng, v.lat],
        icon: <RouteBadge color={v.color}>{v.label}</RouteBadge>,
        pick: () => {
          onSelectVehicle(v.id);
          map.flyTo({ center: [v.lng, v.lat], zoom: 15 });
        },
      })),
    [held, map, onSelectVehicle]
  );
  const stationRows = useMemo(
    () =>
      stations.map((s): Row => ({
        key: s.name,
        name: s.name,
        detail: s.lines.map((l) => t(l.label)).join(t(" and ")),
        at: s.coords,
        icon: <Train className="size-4 shrink-0" />,
        pick: () => setSelectedStation(s),
      })),
    [stations, setSelectedStation]
  );
  const stopRows = useMemo(
    () =>
      (stops ?? []).map((s): Row => ({
        key: s.id,
        name: s.name,
        detail: plural(s.routes.length, "Stop {code}, route {routes}", "Stop {code}, routes {routes}", {
          code: s.code,
          routes: s.routes.join(", "),
        }),
        at: s.coords,
        icon: <Bus className="size-4 shrink-0" />,
        pick: () => setSelectedStop(s),
      })),
    [stops, setSelectedStop]
  );

  return (
    <>
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label={t("Find in this list")}
        placeholder={t("Route, station, stop or stop number")}
        className="w-full shrink-0 rounded-lg border border-zinc-500 bg-transparent px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <div className="-mx-2 min-h-0 flex-1 space-y-4 overflow-y-auto short:flex-none short:overflow-visible">
        <div className="flex flex-wrap gap-2 px-2 pt-1" role="group" aria-label={t("Show live")}>
          {(
            [
              ["showLiveTrains", t("Live trains"), showLiveTrains],
              ["showLiveBuses", t("Live buses"), showLiveBuses],
            ] as const
          ).map(([layer, label, on]) => (
            <label key={layer} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <input
                type="checkbox"
                checked={on}
                onChange={() => toggleLayer(layer)}
                className="size-4 accent-blue-600"
              />
              {label}
            </label>
          ))}
        </div>
        <Rows
          title={t("Trains and buses")}
          rows={vehicleRows}
          from={from}
          query={query}
          empty={
            showLiveTrains || showLiveBuses
              ? t("None on the map just now")
              : t("Tick live trains or buses above to list them")
          }
          onPick={onPick}
        />
        <Rows
          title={t("{rail} stations", { rail: RAIL })}
          rows={stationRows}
          from={from}
          query={query}
          empty={t("None")}
          onPick={onPick}
        />
        <Rows
          title={t("Bus stops")}
          rows={stopRows}
          from={from}
          query={query}
          empty={isError ? t("Couldn't load the bus stops") : stops ? t("None") : t("Loading…")}
          onPick={onPick}
        />
      </div>
    </>
  );
}

interface Props {
  map: MapboxMap;
  stations: Station[];
  vehicles: MapVehicle[];
  onSelectVehicle: (id: string) => void;
  className?: string;
}

/**
 * Everything on the map as a list, nearest first: the way in for anyone who
 * can't see the map or point at it.
 */
export default function MapList({ className, ...props }: Props) {
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const picked = useRef<Row | null>(null);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className={cn(className)} aria-label={t("Map as a list")} title={t("Map as a list")}>
        <List className="size-5" />
      </DialogTrigger>
      <DialogContent
        className="flex h-[min(44rem,calc(100dvh-1.5rem))] max-w-[min(30rem,calc(100%-1.5rem))] flex-col gap-3 p-5 text-foreground short:overflow-y-auto"
        onOpenAutoFocus={(event) => {
          // The title, not the search box: that would bring up a phone's keyboard.
          event.preventDefault();
          title.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          const row = picked.current;
          if (!row) return;
          // What was picked opens its own panel, which takes focus.
          picked.current = null;
          event.preventDefault();
          row.pick();
        }}
      >
        <DialogTitle ref={title} tabIndex={-1} className="text-lg font-semibold">{t("On the map")}</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {t("Trains, buses, stations and stops, nearest first")}
        </DialogDescription>
        <Contents
          {...props}
          onPick={(row) => {
            picked.current = row;
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
