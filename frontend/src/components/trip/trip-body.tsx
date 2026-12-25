import { Play } from "lucide-react";
import type { TripGuide } from "@/hooks/useTripGuidance";
import type { Planner } from "@/hooks/useTripPlanner";
import { useMapStore } from "@/stores/useMapStore";
import { GuidanceActions, GuidanceCard } from "./guidance-panel";
import { TripResults, TripSteps } from "./trip-parts";
import { t } from "@/lib/i18n";

/** What the planner shows under its header, on desktop and mobile alike. */
export default function TripBody({ planner, guide }: { planner: Planner; guide: TripGuide }) {
  const userLocation = useMapStore((s) => s.userLocation);
  const { route, destination } = planner;

  if (guide.trip && guide.guidance) {
    return (
      <div className="space-y-4">
        {/* Always in sight, however far down the steps they have scrolled. */}
        <div className="sticky top-0 z-10 rounded-2xl bg-zinc-900">
          <GuidanceCard guide={guide} />
        </div>
        <GuidanceActions guide={guide} planner={planner} />
        <TripSteps
          route={guide.trip.route}
          destination={guide.trip.destination.name}
          currentLeg={guide.guidance.leg}
        />
      </div>
    );
  }
  if (!planner.showSteps || !route) return <TripResults planner={planner} />;
  return (
    <div className="space-y-4">
      <button
        onClick={() =>
          guide.start({
            route,
            destination: {
              name: destination.text,
              coordinates: [destination.coords!.lng, destination.coords!.lat],
            },
          })
        }
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white hover:bg-blue-700"
      >
        <Play className="size-4 fill-current" /> {t("Start trip")}
      </button>
      {!userLocation && (
        <p className="-mt-2 text-center text-xs text-zinc-400">
          {t("Allow location when asked to be told when to get off")}
        </p>
      )}
      <TripSteps route={route} destination={destination.text} onAvoid={planner.avoidRoute} />
    </div>
  );
}
