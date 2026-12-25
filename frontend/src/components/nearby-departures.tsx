import Loading from "@/components/shared/loading";
import { Loader2, LocateFixed, MapPin } from "lucide-react";
import DepartureRow from "@/components/departure-row";
import { useNearbyArrivals } from "@/hooks/queries";
import { useUserLocation } from "@/hooks/useUserLocation";
import { formatDistance } from "@/lib/format";
import { useMapStore } from "@/stores/useMapStore";
import { t } from "@/lib/i18n";

/** Stations are farther apart than bus stops, so look further for them. */
const SEARCH = {
  CTrain: { radius: 2000, limitStops: 4, limitArrivals: 3, vehicleType: "CTrain" },
  Bus: { radius: 800, limitStops: 4, limitArrivals: 3, vehicleType: "Bus" },
} as const;

/** Departure boards for the stops closest to the user. */
export default function NearbyDepartures({ vehicleType }: { vehicleType: "CTrain" | "Bus" }) {
  const { userLocation, trackArrival } = useMapStore();
  const { isLocating, error, locate } = useUserLocation();
  const { data: stops, isLoading, isError } = useNearbyArrivals(
    userLocation,
    SEARCH[vehicleType]
  );

  if (!userLocation) {
    return (
      <button
        onClick={() => locate()}
        disabled={isLocating}
        className="flex w-full items-center gap-2 px-3 py-3 text-left text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-500/10"
      >
        {isLocating ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <LocateFixed className="size-3.5 shrink-0" />
        )}
        {error ?? t("Use my location to see departures")}
      </button>
    );
  }
  if (isLoading) {
    return <Loading label={t("Loading departures")} className="mx-auto my-4" />;
  }
  if (!stops?.length) {
    return (
      <p className="px-3 py-3 text-xs text-zinc-600 dark:text-zinc-400">
        {isError
          ? t("Couldn't load departures")
          : t(vehicleType === "CTrain" ? "No stations within {distance}" : "No bus stops within {distance}", {
              distance: formatDistance(SEARCH[vehicleType].radius),
            })}
      </p>
    );
  }

  return (
    <div className="divide-y divide-zinc-500/20">
      {stops.map(({ stop, arrivals }) => (
        <div key={stop.stop_id} className="px-2 py-2">
          <div className="mb-1 flex items-center gap-1.5 px-2 text-xs">
            <MapPin className="size-3 shrink-0 text-zinc-600 dark:text-zinc-400" />
            <span className="min-w-0 flex-1 truncate font-medium">{stop.stop_name}</span>
            <span className="text-xs text-zinc-600 dark:text-zinc-400">
              {formatDistance(stop.distance_meters)}
            </span>
          </div>
          {arrivals.map((arrival) => (
            <DepartureRow
              key={`${arrival.trip_id}-${arrival.arrival_timestamp}`}
              arrival={arrival}
              onClick={() => trackArrival(arrival)}
            />
          ))}
          {!arrivals.length && (
            <p className="px-2 text-xs text-zinc-600 dark:text-zinc-400">{t("No departures soon")}</p>
          )}
        </div>
      ))}
    </div>
  );
}
