import { ChevronRight, Navigation, X } from "lucide-react";
import type { Planner } from "@/hooks/useTripPlanner";
import { BackButton, TripForm, TripResults, TripSteps } from "./trip-parts";

/** Desktop trip planner: a floating panel over the map. */
export default function TripPlanner({ planner }: { planner: Planner }) {
  if (!planner.isOpen) {
    return (
      <button
        onClick={() => planner.setOpen(true)}
        className="group absolute right-20 top-4 z-20 flex w-72 items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/95 px-4 py-3 text-left shadow-xl backdrop-blur-xl hover:bg-zinc-800/95 xl:w-80"
      >
        <span className="rounded-xl bg-blue-500/20 p-2">
          <Navigation className="size-5 text-blue-400" />
        </span>
        <span>
          <span className="block text-sm font-medium text-white">Plan a trip</span>
          <span className="block text-xs text-zinc-400">
            Directions with Calgary Transit
          </span>
        </span>
        <ChevronRight className="ml-auto size-5 text-zinc-500 transition-transform group-hover:translate-x-1" />
      </button>
    );
  }

  return (
    <section
      aria-label="Trip planner"
      className="absolute right-20 top-4 z-20 flex max-h-[calc(100%-2rem)] w-[360px] max-w-[calc(100%-7rem)] flex-col rounded-2xl border border-zinc-800 bg-zinc-900/95 shadow-xl backdrop-blur-xl"
    >
      <header className="flex items-center gap-2 border-b border-zinc-800 px-4 py-3">
        {planner.showSteps ? (
          <BackButton onClick={planner.closeSteps} />
        ) : (
          <Navigation className="size-5 text-blue-400" />
        )}
        <h2 className="flex-1 text-sm font-semibold text-white">
          {planner.showSteps ? "Trip details" : "Plan a trip"}
        </h2>
        {(planner.origin.text || planner.destination.text) && (
          <button
            onClick={planner.clear}
            className="rounded-lg px-2 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            Clear
          </button>
        )}
        <button
          onClick={() => planner.setOpen(false)}
          className="-mr-1 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800"
          aria-label="Close trip planner"
        >
          <X className="size-4" />
        </button>
      </header>
      {!planner.showSteps && (
        // Outside the scroller, so suggestions can hang over the results.
        <div className="px-4 pt-3">
          <TripForm planner={planner} />
        </div>
      )}
      <div className="min-h-0 overflow-y-auto p-4">
        {planner.showSteps ? <TripSteps planner={planner} /> : <TripResults planner={planner} />}
      </div>
    </section>
  );
}
