import { usePanelFocus } from "@/hooks/usePanelFocus";
import { CITY } from "@/lib/city";
import { Navigation, Search, X } from "lucide-react";
import { useSheetDrag } from "@/hooks/useSheetDrag";
import type { Planner } from "@/hooks/useTripPlanner";
import { formatDuration } from "@/lib/format";
import type { TripGuide } from "@/hooks/useTripGuidance";
import { ShareButton } from "@/components/shared/small-actions";
import TripBody from "./trip-body";
import { BackButton, TripForm } from "./trip-parts";
import { t } from "@/lib/i18n";

/** Mobile trip planner: a bottom sheet that leaves the route visible above. */
export default function TripSheet({
  planner,
  guide,
}: {
  planner: Planner;
  guide: TripGuide;
}) {
  const { offset, handlers } = useSheetDrag(() => planner.setOpen(false));
  const { segments, route, destination } = planner;

  const { guidance } = guide;
  const guiding = !!guidance;
  const panel = usePanelFocus<HTMLElement>(
    planner.isOpen && (guiding ? "guide" : planner.showSteps ? "steps" : "form"),
    () => planner.setOpen(false),
    '[data-opens="planner"]'
  );

  if (!planner.isOpen) {
    const seconds =
      planner.hasRoutes ? route?.summary.total_duration : segments?.[0]?.duration;
    return (
      <div className="absolute left-3 right-20 top-3 narrow:right-3 z-20 flex items-center rounded-2xl border border-zinc-800 bg-zinc-900/95 shadow-xl backdrop-blur-xl">
        <button
          data-opens="planner"
          onClick={() => planner.setOpen(true)}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-3 text-left"
        >
          <span className="rounded-xl bg-blue-500/20 p-2">
            <Navigation className="size-5 text-blue-400" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium text-white">
              {guidance?.headline ?? (segments ? destination.text : t("Plan a trip"))}
            </span>
            <span className="block truncate text-xs text-zinc-400">
              {guidance?.detail ??
                (segments && seconds
                  ? t("{time}, tap for steps", { time: formatDuration(seconds) })
                  : t("Directions with {agency}", { agency: CITY.agency }))}
            </span>
          </span>
          {!segments && !guiding && <Search className="size-4 text-zinc-400 narrow:hidden" />}
        </button>
        {segments && !guiding && (
          <button
            onClick={planner.clear}
            className="p-4 text-zinc-400"
            aria-label={t("Clear route")}
          >
            <X className="size-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <section
      aria-label={t("Trip planner")}
      {...panel}
      {...handlers}
      style={{
        transform: `translateY(${offset ?? 0}px)`,
        transition: offset === null ? "transform 260ms cubic-bezier(0.32,0.72,0,1)" : "none",
      }}
      className="absolute inset-x-0 bottom-0 z-30 flex h-[56%] flex-col rounded-t-3xl border border-zinc-800 bg-zinc-900 shadow-2xl outline-none short:fixed short:h-dvh short:overflow-y-auto short:rounded-none"
    >
      <div className="shrink-0 touch-none">
        <div className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-zinc-700" aria-hidden />
        <header className="flex items-center gap-2 px-4 narrow:flex-wrap narrow:justify-end pb-1 pt-2">
          {planner.showSteps && !guiding && <BackButton onClick={planner.closeSteps} />}
          <h2 data-panel-title tabIndex={-1} className="flex-1 narrow:order-last narrow:basis-full text-sm font-semibold text-white">
            {guiding ? t("Your trip") : planner.showSteps ? t("Trip details") : t("Plan a trip")}
          </h2>
          {!guiding && planner.shared && planner.hasEnds && (
          <ShareButton view={planner.shared} label={t("Share this trip")} title={planner.destination.text} className="text-zinc-400" />
        )}
        {!guiding && (planner.origin.text || planner.destination.text) && (
            <button
              onClick={planner.clear}
              className="rounded-lg px-2 py-2 text-xs font-medium text-zinc-400"
            >
              {t("Clear")}
            </button>
          )}
          <button
            onClick={() => planner.setOpen(false)}
            className="-mr-1 rounded-lg p-2.5 text-zinc-400"
            aria-label={t("Close trip planner")}
          >
            <X className="size-4" />
          </button>
        </header>
      </div>
      {!planner.showSteps && !guiding && (
        <div className="px-4 pt-1">
          <TripForm planner={planner} />
        </div>
      )}
      <div
        data-sheet-scroll
        className="min-h-0 flex-1 overflow-y-auto short:flex-none short:overflow-visible overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3"
      >
        <TripBody planner={planner} guide={guide} />
      </div>
    </section>
  );
}
