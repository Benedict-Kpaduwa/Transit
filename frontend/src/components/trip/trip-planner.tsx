import { usePanelFocus } from "@/hooks/usePanelFocus";
import { CITY } from "@/lib/city";
import { ChevronRight, Navigation, X } from "lucide-react";
import type { Planner } from "@/hooks/useTripPlanner";
import type { TripGuide } from "@/hooks/useTripGuidance";
import { ShareButton } from "@/components/shared/small-actions";
import TripBody from "./trip-body";
import { BackButton, TripForm } from "./trip-parts";
import { t } from "@/lib/i18n";

/** Desktop trip planner: a floating panel over the map. */
export default function TripPlanner({
  planner,
  guide,
}: {
  planner: Planner;
  guide: TripGuide;
}) {
  const guiding = !!guide.guidance;
  const panel = usePanelFocus<HTMLElement>(
    planner.isOpen && (guiding ? "guide" : planner.showSteps ? "steps" : "form"),
    () => planner.setOpen(false),
    '[data-opens="planner"]'
  );
  if (!planner.isOpen) {
    return (
      <button
        data-opens="planner"
        onClick={() => planner.setOpen(true)}
        className="group absolute right-20 top-4 z-20 flex w-72 items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/95 px-4 py-3 text-left shadow-xl backdrop-blur-xl hover:bg-zinc-800/95 xl:w-80"
      >
        <span className="rounded-xl bg-blue-500/20 p-2">
          <Navigation className="size-5 text-blue-400" />
        </span>
        <span>
          <span className="block text-sm font-medium text-white">
            {guide.guidance?.headline ?? t("Plan a trip")}
          </span>
          <span className="block text-xs text-zinc-400">
            {guide.guidance?.detail ?? t("Directions with {agency}", { agency: CITY.agency })}
          </span>
        </span>
        <ChevronRight className="ml-auto size-5 text-zinc-400 transition-transform group-hover:translate-x-1" />
      </button>
    );
  }

  return (
    <section
      aria-label={t("Trip planner")}
      {...panel}
      className="absolute right-20 top-4 z-20 flex max-h-[calc(100%-2rem)] w-[360px] max-w-[calc(100%-7rem)] flex-col rounded-2xl border border-zinc-800 bg-zinc-900/95 shadow-xl outline-none backdrop-blur-xl short:overflow-y-auto"
    >
      <header className="flex items-center gap-2 border-b border-zinc-800 px-4 py-3">
        {planner.showSteps && !guiding ? (
          <BackButton onClick={planner.closeSteps} />
        ) : (
          <Navigation className="size-5 text-blue-400" />
        )}
        <h2 data-panel-title tabIndex={-1} className="flex-1 text-sm font-semibold text-white">
          {guiding ? t("Your trip") : planner.showSteps ? t("Trip details") : t("Plan a trip")}
        </h2>
        {!guiding && planner.shared && planner.hasEnds && (
          <ShareButton view={planner.shared} label={t("Share this trip")} title={planner.destination.text} className="text-zinc-400" />
        )}
        {!guiding && (planner.origin.text || planner.destination.text) && (
          <button
            onClick={planner.clear}
            className="rounded-lg px-2 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            {t("Clear")}
          </button>
        )}
        <button
          onClick={() => planner.setOpen(false)}
          className="-mr-1 rounded-lg p-2 text-zinc-400 hover:bg-zinc-800"
          aria-label={t("Close trip planner")}
        >
          <X className="size-4" />
        </button>
      </header>
      {!planner.showSteps && !guiding && (
        // Outside the scroller, so suggestions can hang over the results.
        <div className="px-4 pt-3">
          <TripForm planner={planner} />
        </div>
      )}
      <div className="min-h-0 overflow-y-auto p-4 short:shrink-0 short:overflow-visible">
        <TripBody planner={planner} guide={guide} />
      </div>
    </section>
  );
}
