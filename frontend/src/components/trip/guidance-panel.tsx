import { useState } from "react";
import {
  AlertTriangle,
  BellRing,
  Bike,
  Bus,
  Car,
  Clock,
  Crosshair,
  Flag,
  Footprints,
  Train,
} from "lucide-react";
import type { TripGuide } from "@/hooks/useTripGuidance";
import type { Planner } from "@/hooks/useTripPlanner";
import { formatClock } from "@/lib/format";
import { vehicleName, type Guidance } from "@/lib/guidance";
import { askToNotify, canNotify } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { useMapStore } from "@/stores/useMapStore";
import { t } from "@/lib/i18n";

const ICONS = {
  leave: Clock,
  walk: Footprints,
  wait: Bus,
  ride: Bus,
  arrived: Flag,
  problem: AlertTriangle,
};

const TONES = {
  calm: "border-zinc-700 bg-zinc-800/70",
  soon: "border-amber-500/60 bg-amber-500/15",
  now: "border-blue-400/70 bg-blue-600/30",
  problem: "border-red-500/70 bg-red-500/20",
};

const toneOf = (g: Guidance) => (g.phase === "problem" ? "problem" : g.urgency);

/** What to do now, in the largest type that fits. */
export function GuidanceCard({ guide }: { guide: TripGuide }) {
  const { guidance, trip } = guide;
  if (!guidance || !trip) return null;
  const segment = trip.route.segments[guidance.leg];
  const train = segment?.vehicle_type === "CTrain";
  const Icon =
    train && (guidance.phase === "wait" || guidance.phase === "ride")
      ? Train
      : guidance.phase === "walk" && segment?.type === "drive"
        ? Car
        : guidance.phase === "walk" && segment?.type === "bike"
          ? Bike
          : ICONS[guidance.phase];
  return (
    <div className={cn("rounded-2xl border p-4", TONES[toneOf(guidance)])}>
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-6 shrink-0 text-white" aria-hidden />
        {/* Read out when it changes; at once if something has gone wrong. */}
        <div
          role={guidance.phase === "problem" ? "alert" : "status"}
          className="min-w-0 flex-1"
        >
          <p className="text-lg font-bold leading-snug text-white">{guidance.headline}</p>
          <p className="mt-0.5 text-sm text-zinc-300">{guidance.detail}</p>
        </div>
      </div>
      {guidance.phase !== "arrived" && (
        <p className="mt-3 flex flex-wrap justify-between gap-x-2 text-xs text-zinc-400">
          <span>{t("Arrive about {time}", { time: formatClock(guidance.arriveAt) })}</span>
          {guidance.realtime ? (
            <span className="font-medium text-green-400">{t("Live")}</span>
          ) : (
            <span>{t("From the timetable")}</span>
          )}
        </p>
      )}
    </div>
  );
}

export function GuidanceActions({ guide, planner }: { guide: TripGuide; planner: Planner }) {
  const { guidance, trip, stop } = guide;
  const [permission, setPermission] = useState(() =>
    canNotify() ? Notification.permission : "denied"
  );
  const setTrackedVehicle = useMapStore((s) => s.setTrackedVehicle);
  const userLocation = useMapStore((s) => s.userLocation);
  if (!guidance || !trip) return null;

  const { segments } = trip.route;
  const ride = segments.slice(guidance.leg).find((s) => s.type === "transit");
  const here = guide.location ?? userLocation;
  const button =
    "flex items-center justify-center gap-1.5 rounded-xl bg-zinc-800 px-3 py-2.5 text-xs font-semibold text-white hover:bg-zinc-700";

  return (
    <div className="space-y-2">
      {guidance.phase === "problem" && here && (
        <button
          onClick={() => {
            stop();
            planner.replanFrom(here, trip.destination);
          }}
          className="w-full rounded-xl bg-blue-600 py-3 text-sm font-semibold text-white hover:bg-blue-700"
        >
          {t("Find another way")}
        </button>
      )}
      {!guide.hasLocation && guidance.phase !== "arrived" && (
        <p className="text-xs text-zinc-400">
          {t("Going by the clock. Allow location for prompts based on where you are.")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {ride?.trip_id && (
          <button
            onClick={() =>
              setTrackedVehicle({
                tripId: ride.trip_id!,
                vehicleType: ride.vehicle_type ?? "Bus",
                label: ride.line ?? ride.route_short_name ?? "",
                headsign: ride.headsign ?? "",
                color: ride.color ?? "#22c55e",
              })
            }
            className={cn(button, "flex-1")}
          >
            <Crosshair className="size-3.5" /> {t("Show {vehicle}", { vehicle: vehicleName(ride) })}
          </button>
        )}
        {permission === "default" && (
          <button
            onClick={async () => setPermission((await askToNotify()) ? "granted" : "denied")}
            className={cn(button, "flex-1")}
          >
            <BellRing className="size-3.5" /> {t("Notify me")}
          </button>
        )}
        <button onClick={stop} className={cn(button, "flex-1")}>
          {guidance.phase === "arrived" ? t("Done") : t("End trip")}
        </button>
      </div>
      {permission === "granted" && (
        <p className="text-xs text-zinc-400">
          {t("Notifications work while this page stays open, even in the background.")}
        </p>
      )}
    </div>
  );
}
