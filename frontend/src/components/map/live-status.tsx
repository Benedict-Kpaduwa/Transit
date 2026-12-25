import RouteBadge from "@/components/shared/route-badge";
import { Crosshair, Loader2, WifiOff, X } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { MapVehicle } from "@/components/map/vehicle-layer";
import type { Vehicle } from "@/services/api";
import { useLiveSources } from "@/hooks/queries";
import { CITY } from "@/lib/city";
import { formatDelay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMapStore, type TrackedVehicle } from "@/stores/useMapStore";
import { plural, t } from "@/lib/i18n";

/** "3 Red, 4 Blue", or a total where there are more lines than fit. */
function countTrains(trains: Vehicle[]): string {
  if (CITY.lines.length > 2) return plural(trains.length, "{n} train", "{n} trains");
  return CITY.lines
    .map(({ name }) => `${trains.filter((v) => v.line === name).length} ${t(name)}`)
    .join(", ");
}

/** The pill at the top of the map saying what live data is showing. */
export function LiveStatus({
  trains,
  buses,
}: {
  trains: UseQueryResult<Vehicle[]>;
  buses: UseQueryResult<Vehicle[]>;
}) {
  const { showLiveTrains, showLiveBuses } = useMapStore();
  const { data: sources } = useLiveSources();
  const active = [showLiveTrains && trains, showLiveBuses && buses].filter((q) => !!q);
  if (!active.length) return null;

  const loading = active.some((q) => q.isLoading);
  // Not the same as there being none about just now.
  const noBuses = showLiveBuses && sources?.buses === false;
  const failed = active.some((q) => q.isError);
  const liveTrains = showLiveTrains && trains.data?.some((v) => v.realtime !== false);
  const liveBuses = showLiveBuses && !!buses.data?.length;
  const live = liveTrains || liveBuses;
  const parts = [
    showLiveTrains &&
      trains.data &&
      countTrains(trains.data) + (liveBuses && !liveTrains ? ` (${t("timetable")})` : ""),
    showLiveBuses &&
      buses.data &&
      (noBuses ? "" : plural(buses.data.length, "{n} bus", "{n} buses")),
  ].filter(Boolean);

  return (
    <div
      className={cn(
        "pointer-events-none absolute left-1/2 top-24 z-[5] -translate-x-1/2 md:left-4 md:top-40 md:translate-x-0 xl:left-6 max-md:short:left-3 max-md:short:top-20 max-md:short:narrow:top-32 max-md:short:max-w-[9.5rem] max-md:short:translate-x-0",
      )}
    >
      {/* The counts change every few seconds: read out only what matters. */}
      <p role="status" className="sr-only">
        {failed ? t("Live data interrupted, retrying") : loading ? t("Connecting to live data") : t("Live data connected")}
      </p>
      <div
        className={cn(
          "flex items-center gap-2 w-max max-w-[calc(100vw-6rem)] rounded-xl border px-4 py-2 text-xs max-md:short:max-w-full max-md:short:px-2 max-md:short:py-1 font-medium backdrop-blur-sm",
          failed
            ? "border-red-700 bg-red-900/85 text-red-100"
            : loading
              ? "border-amber-700 bg-amber-900/85 text-amber-100"
              : "border-green-700 bg-green-900/85 text-green-100"
        )}
      >
        {failed ? (
          <>
            <WifiOff className="size-3" /> {t("Live data interrupted, retrying")}
          </>
        ) : loading ? (
          <>
            <Loader2 className="size-3 animate-spin" /> {t("Connecting to live data")}
          </>
        ) : (
          <>
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-400 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-green-500" />
            </span>
            {parts.length > 0 && t(live ? "Live: {what}" : "Timetable: {what}", { what: parts.join(t(" and ")) })}
            {parts.length > 0 && noBuses && " · "}
            {noBuses && t("No live buses here yet")}
          </>
        )}
      </div>
    </div>
  );
}

export function TrackingPanel({
  tracked,
  vehicle,
  following,
  onRecenter,
  onStop,
}: {
  tracked: TrackedVehicle;
  vehicle: MapVehicle | undefined;
  following: boolean;
  onRecenter: () => void;
  onStop: () => void;
}) {
  const bus = tracked.vehicleType === "Bus";
  return (
    <div className="absolute bottom-24 left-4 z-10 w-64 short:bottom-3 short:z-20 max-w-[calc(100vw-6rem)] rounded-2xl border border-zinc-700 bg-zinc-950/95 p-3.5 text-white shadow-xl">
      <div className="flex items-center gap-2">
        <RouteBadge color={tracked.color}>{tracked.label}</RouteBadge>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {tracked.headsign}
        </span>
        <button
          onClick={onStop}
          className="-m-1 rounded-lg p-2 text-zinc-400 hover:bg-zinc-800"
          aria-label={t("Stop following")}
        >
          <X className="size-4" />
        </button>
      </div>
      <p role="status" className="mt-2 text-xs text-zinc-300">
        {!vehicle
          ? bus
            ? t("No live position for this bus yet. It will appear here once it's on the road.")
            : t("No live position for this train yet. It will appear here once it's on its way.")
          : vehicle.nextStop
            ? t("Next: {stop}", { stop: vehicle.nextStop })
            : bus ? t("Following this bus live") : t("Following this train live")}
      </p>
      {vehicle?.delay !== undefined && (
        <p className="text-xs text-zinc-400">{formatDelay(vehicle.delay)}</p>
      )}
      {vehicle && !following && (
        <button
          onClick={onRecenter}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-800 py-2 text-xs font-semibold hover:bg-zinc-700"
        >
          <Crosshair className="size-3.5" /> {t("Re-centre")}
        </button>
      )}
    </div>
  );
}
