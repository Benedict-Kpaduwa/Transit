import { useEffect, useState } from "react";
import { Loader2, Navigation, X } from "lucide-react";
import { SaveStopButton, ShareButton } from "@/components/shared/small-actions";
import DepartureRow from "@/components/departure-row";
import { useStationArrivals } from "@/hooks/queries";
import { prefersReducedMotion, useSheetDrag } from "@/hooks/useSheetDrag";
import { LINE_COLORS } from "@/lib/map/layers";
import { useMapStore } from "@/stores/useMapStore";
import type { Station } from "@/types";

const EXIT_MS = 260;

/** Station departures: a bottom sheet on mobile, a floating card on desktop. */
export default function StationSheet({
  station,
  isMobile,
  onClose,
}: {
  station: Station | null;
  isMobile: boolean;
  onClose: () => void;
}) {
  // Keep showing the last station while the sheet animates away.
  const [shown, setShown] = useState(station);
  const [visible, setVisible] = useState(false);
  if (station && station !== shown) setShown(station);

  const { data: arrivals, isLoading, isError } = useStationArrivals(station?.name ?? null);
  const { getDirectionsTo, trackArrival } = useMapStore();
  const { offset, handlers } = useSheetDrag(onClose, isMobile);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setVisible(!!station));
    const timer = station
      ? undefined
      : setTimeout(() => setShown(null), prefersReducedMotion() ? 0 : EXIT_MS);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
    };
  }, [station]);

  if (!shown) return null;
  const lines = shown.shared ? (["Red", "Blue"] as const) : ([shown.line] as const);

  return (
    <div
      className={
        isMobile
          ? "mb-safe absolute inset-x-3 bottom-3 z-20"
          : "absolute bottom-8 right-20 z-20 w-80"
      }
    >
      <section
        aria-label={shown.name}
        {...handlers}
        style={{
          transform: `translateY(${offset ?? (visible ? 0 : 24)}px)`,
          opacity: visible ? 1 : 0,
          transition:
            offset === null
              ? "transform 260ms cubic-bezier(0.32,0.72,0,1), opacity 200ms ease"
              : "none",
          touchAction: isMobile ? "none" : undefined,
        }}
        className="dark rounded-2xl border border-zinc-800 bg-zinc-900/95 p-4 text-white shadow-2xl backdrop-blur-xl"
      >
        {isMobile && (
          <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-zinc-700" aria-hidden />
        )}
        <div className="flex items-start gap-1">
          <div className="flex-1">
            <h2 className="text-lg font-semibold leading-tight">{shown.name}</h2>
            <div className="mt-1.5 flex gap-1.5">
              {lines.map((line) => (
                <span
                  key={line}
                  className="rounded-md px-2 py-0.5 text-xs font-bold"
                  style={{ backgroundColor: LINE_COLORS[line] }}
                >
                  {line} Line
                </span>
              ))}
            </div>
          </div>
          <SaveStopButton
            stop={{ kind: "station", id: shown.name, name: shown.name, coords: shown.coords }}
            className="-my-1 text-zinc-300"
          />
          <ShareButton
            view={{ kind: "station", name: shown.name }}
            title={shown.name}
            className="-my-1 text-zinc-300"
          />
          <button
            onClick={onClose}
            className="-m-1 rounded-full p-2 text-zinc-400 hover:bg-zinc-800"
            aria-label="Close station"
          >
            <X className="size-4" />
          </button>
        </div>

        <h3 className="mt-4 text-xs font-bold uppercase tracking-wider text-zinc-400">
          Departures
        </h3>
        <div data-sheet-scroll className="mt-1 max-h-56 touch-pan-y overflow-y-auto">
          {isLoading ? (
            <Loader2 className="my-3 size-4 animate-spin text-zinc-500" />
          ) : arrivals?.length ? (
            arrivals.map((arrival) => (
              <DepartureRow
                key={`${arrival.trip_id}-${arrival.stop_id}`}
                arrival={arrival}
                onClick={() => trackArrival(arrival)}
              />
            ))
          ) : (
            <p className="py-2 text-xs text-zinc-400">
              {isError ? "Couldn't load departures" : "No departures in the next 3 hours"}
            </p>
          )}
        </div>
        <button
          onClick={() => getDirectionsTo({ name: shown.name, coordinates: shown.coords })}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold hover:bg-blue-500"
        >
          <Navigation className="size-4" /> Directions here
        </button>
      </section>
    </div>
  );
}
