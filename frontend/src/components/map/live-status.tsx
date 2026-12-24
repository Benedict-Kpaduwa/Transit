import { Crosshair, Loader2, WifiOff, X } from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";
import type { MapVehicle } from "@/components/map/vehicle-layer";
import type { Vehicle } from "@/services/api";
import { formatDelay } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMapStore, type TrackedVehicle } from "@/stores/useMapStore";

/** The pill at the top of the map saying what live data is showing. */
export function LiveStatus({
  trains,
  buses,
}: {
  trains: UseQueryResult<Vehicle[]>;
  buses: UseQueryResult<Vehicle[]>;
}) {
  const { showLiveTrains, showLiveBuses, plannerOpen } = useMapStore();
  const active = [showLiveTrains && trains, showLiveBuses && buses].filter((q) => !!q);
  if (!active.length) return null;

  const loading = active.some((q) => q.isLoading);
  const failed = active.some((q) => q.isError);
  const parts = [
    showLiveTrains &&
      trains.data &&
      `${trains.data.filter((t) => t.line === "Red").length} Red, ${
        trains.data.filter((t) => t.line === "Blue").length
      } Blue`,
    showLiveBuses && buses.data && `${buses.data.length} ${buses.data.length === 1 ? "bus" : "buses"}`,
  ].filter(Boolean);

  return (
    <div
      className={cn(
        "pointer-events-none absolute left-1/2 top-24 z-10 -translate-x-1/2 md:top-4",
        plannerOpen && "md:hidden" // the open planner needs the room
      )}
    >
      <div
        role="status"
        className={cn(
          "flex items-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2 text-xs font-medium backdrop-blur-sm",
          failed
            ? "border-red-700 bg-red-900/85 text-red-100"
            : loading
              ? "border-amber-700 bg-amber-900/85 text-amber-100"
              : "border-green-700 bg-green-900/85 text-green-100"
        )}
      >
        {failed ? (
          <>
            <WifiOff className="size-3" /> Live data interrupted, retrying
          </>
        ) : loading ? (
          <>
            <Loader2 className="size-3 animate-spin" /> Connecting to live data
          </>
        ) : (
          <>
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-green-400 opacity-75" />
              <span className="relative inline-flex size-2 rounded-full bg-green-500" />
            </span>
            Live: {parts.join(" and ")}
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
  const noun = tracked.vehicleType === "Bus" ? "bus" : "train";
  return (
    <div className="absolute bottom-24 left-4 z-10 w-64 max-w-[calc(100vw-6rem)] rounded-2xl border border-zinc-700 bg-zinc-950/95 p-3.5 text-white shadow-xl">
      <div className="flex items-center gap-2">
        <span
          className="rounded-md px-2 py-0.5 text-xs font-bold"
          style={{ backgroundColor: tracked.color }}
        >
          {tracked.label}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {tracked.headsign}
        </span>
        <button
          onClick={onStop}
          className="-m-1 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800"
          aria-label="Stop following"
        >
          <X className="size-4" />
        </button>
      </div>
      <p className="mt-2 text-xs text-zinc-300">
        {!vehicle
          ? `No live position for this ${noun} yet. It will appear here once it's on the road.`
          : vehicle.nextStop
            ? `Next: ${vehicle.nextStop}`
            : `Following this ${noun} live`}
      </p>
      {vehicle?.delay !== undefined && (
        <p className="text-xs text-zinc-400">{formatDelay(vehicle.delay)}</p>
      )}
      {vehicle && !following && (
        <button
          onClick={onRecenter}
          className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg bg-zinc-800 py-1.5 text-xs font-semibold hover:bg-zinc-700"
        >
          <Crosshair className="size-3.5" /> Re-centre
        </button>
      )}
    </div>
  );
}
