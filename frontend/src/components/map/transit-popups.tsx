import Loading from "@/components/shared/loading";
import { inkOn } from "@/lib/ink";
import { useEffect, useState } from "react";
import { Bus, Crosshair, Navigation, Route, Train, X } from "lucide-react";
import Popup from "@/components/map/map-popup";
import PunctualityNote from "@/components/punctuality-note";
import {
  SaveStopButton,
  ShareButton,
  WatchRouteButton,
} from "@/components/shared/small-actions";
import DepartureRow from "@/components/departure-row";
import type { MapVehicle } from "@/components/map/vehicle-layer";
import { useStopArrivals } from "@/hooks/queries";
import { RAIL, lineNamed } from "@/lib/city";
import { formatAgo, formatClock, formatDelay } from "@/lib/format";
import { useMapStore } from "@/stores/useMapStore";
import type { BusStop } from "@/types";
import { t } from "@/lib/i18n";

const CARD =
  "dark w-[min(18.75rem,calc(100vw-3rem))] overflow-hidden rounded-2xl border border-zinc-700/60 bg-zinc-900 text-white shadow-2xl";

function Header({
  color,
  icon: Icon,
  title,
  subtitle,
  onClose,
  children,
}: {
  children?: React.ReactNode;
  color: string;
  icon: typeof Bus;
  title: string;
  subtitle: string;
  onClose: () => void;
}) {
  return (
    <div className="flex items-center gap-3 p-3.5 narrow:flex-wrap narrow:justify-end narrow:gap-x-0" style={{ backgroundColor: color, color: inkOn(color) }}>
      <span className="rounded-xl bg-current/15 p-2 narrow:mr-auto">
        <Icon className="size-5" />
      </span>
      <div className="min-w-0 flex-1 narrow:order-last narrow:basis-full">
        <h2 data-panel-title tabIndex={-1} className="text-base font-bold leading-tight">{title}</h2>
        <p className="truncate text-xs">{subtitle}</p>
      </div>
      {children && <div className="-m-1 flex self-start">{children}</div>}
      <button
        onClick={onClose}
        className="-m-1 self-start rounded-full p-2 hover:bg-current/15"
        aria-label={t("Close")}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-zinc-800 py-2 text-xs last:border-0">
      <span className="shrink-0 text-zinc-400">{label}</span>
      <span className="text-right font-semibold">{value}</span>
    </div>
  );
}

export function VehiclePopup({
  vehicle,
  onClose,
  onViewRoute,
}: {
  vehicle: MapVehicle;
  onClose: () => void;
  onViewRoute: (route: string) => void;
}) {
  const setTrackedVehicle = useMapStore((s) => s.setTrackedVehicle);
  const isTrain = vehicle.vehicleType === "CTrain";
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  return (
    <Popup
      at={[vehicle.lng, vehicle.lat]}
      followId={vehicle.id}
      offset={34}
      label={`${isTrain ? RAIL : t("Bus")} ${t(vehicle.label)}`}
      onClose={onClose}
    >
      <div className={CARD}>
        <Header
          color={vehicle.color}
          icon={isTrain ? Train : Bus}
          title={isTrain ? t(lineNamed(vehicle.label)?.label ?? vehicle.label) : t("Route {route}", { route: vehicle.label })}
          subtitle={vehicle.headsign ? t("to {place}", { place: vehicle.headsign }) : t("Destination unknown")}
          onClose={onClose}
        />
        <div className="px-3.5 pb-3.5 pt-1.5">
          {vehicle.nextStop && <Fact label={t("Next stop")} value={vehicle.nextStop} />}
          {vehicle.nextStopTime && (
            <Fact label={t("Arriving")} value={formatClock(vehicle.nextStopTime)} />
          )}
          {vehicle.delay !== undefined && (
            <Fact label={t("Running")} value={formatDelay(vehicle.delay)} />
          )}
          <Fact
            label={isTrain ? t("Position") : t("Last report")}
            value={
              !isTrain
                ? formatAgo(vehicle.timestamp, now)
                : vehicle.live
                  ? t("Estimated from stop times")
                  : t("From the timetable")
            }
          />
          {!isTrain && <Fact label={t("Bus")} value={vehicle.id} />}
          <PunctualityNote route={vehicle.route} className="pt-2 text-xs text-zinc-400" />
          <div className="mt-2.5 grid grid-cols-2 gap-2 narrow:grid-cols-1">
            <button
              onClick={() => {
                setTrackedVehicle({
                  tripId: vehicle.tripId,
                  vehicleType: vehicle.vehicleType,
                  label: vehicle.label,
                  headsign: vehicle.headsign,
                  color: vehicle.color,
                });
                onClose();
              }}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2 text-xs font-semibold hover:bg-blue-700"
            >
              <Crosshair className="size-3.5" /> {t("Follow")}
            </button>
            <button
              onClick={() => {
                onViewRoute(vehicle.route);
                onClose();
              }}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-zinc-800 py-2 text-xs font-semibold hover:bg-zinc-700"
            >
              <Route className="size-3.5" /> {t("View route")}
            </button>
            <WatchRouteButton
              route={{ route: vehicle.route, label: vehicle.label, color: vehicle.color }}
              className="col-span-full rounded-xl bg-zinc-800 py-2 text-xs font-semibold hover:bg-zinc-700"
            />
          </div>
        </div>
      </div>
    </Popup>
  );
}

export function StopPopup({ stop, onClose }: { stop: BusStop; onClose: () => void }) {
  const { data: arrivals, isLoading, isError } = useStopArrivals(stop.id);
  const { getDirectionsTo, trackArrival } = useMapStore();

  return (
    <Popup at={stop.coords} offset={12} label={stop.name} onClose={onClose}>
      <div className={CARD}>
        <Header
          color="#15803d"
          icon={Bus}
          title={stop.name}
          subtitle={t("Stop {code}", { code: stop.code })}
          onClose={onClose}
        >
          <SaveStopButton
            stop={{ kind: "stop", id: stop.id, name: stop.name, coords: stop.coords }}
          />
          <ShareButton view={{ kind: "stop", id: stop.id }} title={stop.name} />
        </Header>
        <div className="space-y-3 p-3.5">
          <div className="flex flex-wrap gap-1">
            {stop.routes.slice(0, 12).map((route) => (
              <span
                key={route}
                className="rounded-md bg-zinc-800 px-1.5 py-0.5 text-xs font-bold text-zinc-200"
              >
                {route}
              </span>
            ))}
            {stop.routes.length > 12 && (
              <span className="px-1 text-xs text-zinc-400">
                {t("+{n} more", { n: stop.routes.length - 12 })}
              </span>
            )}
          </div>
          <div className="max-h-44 space-y-1 overflow-y-auto">
            {isLoading ? (
              <Loading label={t("Loading departures")} className="mx-auto my-3" />
            ) : isError ? (
              <p className="py-2 text-xs text-red-400">{t("Couldn't load departures")}</p>
            ) : arrivals?.length ? (
              arrivals.map((arrival) => (
                <DepartureRow
                  key={`${arrival.trip_id}-${arrival.arrival_timestamp}`}
                  arrival={arrival}
                  onClick={() => {
                    trackArrival(arrival);
                    onClose();
                  }}
                />
              ))
            ) : (
              <p className="py-2 text-xs text-zinc-400">
                {t("No departures in the next 3 hours")}
              </p>
            )}
          </div>
          <button
            onClick={() => {
              getDirectionsTo({ name: stop.name, coordinates: stop.coords });
              onClose();
            }}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 py-2 text-xs font-semibold hover:bg-blue-700"
          >
            <Navigation className="size-3.5" /> {t("Directions here")}
          </button>
        </div>
      </div>
    </Popup>
  );
}
