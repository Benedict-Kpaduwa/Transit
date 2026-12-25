import Loading from "@/components/shared/loading";
import { usePanelFocus } from "@/hooks/usePanelFocus";
import { prefersReducedMotion } from "@/lib/motion";
import RouteBadge from "@/components/shared/route-badge";
import { useEffect, useState } from "react";
import { Navigation, X } from "lucide-react";
import { SaveStopButton, ShareButton } from "@/components/shared/small-actions";
import DepartureRow from "@/components/departure-row";
import { useStationArrivals } from "@/hooks/queries";
import { useSheetDrag } from "@/hooks/useSheetDrag";
import { useMapStore } from "@/stores/useMapStore";
import type { Station } from "@/types";
import { t } from "@/lib/i18n";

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

  const panel = usePanelFocus<HTMLElement>(station?.name, onClose);

  if (!shown) return null;

  return (
    <div
      className={
        isMobile
          ? "mb-safe absolute inset-x-3 bottom-3 z-20 short:fixed short:inset-0 short:z-30 short:m-0"
          : "absolute bottom-8 right-20 z-20 w-80 short:bottom-4"
      }
    >
      <section
        aria-label={shown.name}
        inert={!station}
        {...panel}
        {...handlers}
        style={{
          transform: `translateY(${offset ?? (visible ? 0 : 24)}px)`,
          opacity: visible ? 1 : 0,
          transition:
            offset === null
              ? "transform 260ms cubic-bezier(0.32,0.72,0,1), opacity 200ms ease"
              : "none",
        }}
        className="dark max-md:touch-none short:touch-pan-y short:max-h-[calc(100dvh-1rem)] short:overflow-y-auto rounded-2xl max-md:short:h-dvh max-md:short:max-h-none max-md:short:rounded-none border outline-none border-zinc-800 bg-zinc-900/95 p-4 text-white shadow-2xl backdrop-blur-xl"
      >
        {isMobile && (
          <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-zinc-700" aria-hidden />
        )}
        <div className="flex items-start gap-1">
          <div className="flex-1">
            <h2 data-panel-title tabIndex={-1} className="text-lg outline-none font-semibold leading-tight">{shown.name}</h2>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {shown.lines.map((line) => (
                <RouteBadge key={line.name} color={line.color}>
                  {t(line.label)}
                </RouteBadge>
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
            aria-label={t("Close station")}
          >
            <X className="size-4" />
          </button>
        </div>

        <h3 className="mt-4 text-xs font-bold uppercase tracking-wider text-zinc-400">
          {t("Departures")}
        </h3>
        <div data-sheet-scroll className="mt-1 max-h-56 touch-pan-y overflow-y-auto short:max-h-none">
          {isLoading ? (
            <Loading label={t("Loading departures")} className="my-3" />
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
              {isError ? t("Couldn't load departures") : t("No departures in the next 3 hours")}
            </p>
          )}
        </div>
        <button
          onClick={() => getDirectionsTo({ name: shown.name, coordinates: shown.coords })}
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2.5 text-sm font-semibold hover:bg-blue-700"
        >
          <Navigation className="size-4" /> {t("Directions here")}
        </button>
      </section>
    </div>
  );
}
