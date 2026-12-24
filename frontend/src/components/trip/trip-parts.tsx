import { useId, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Bus,
  Car,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Footprints,
  Loader2,
  LocateFixed,
  MapPin,
  Train,
  X,
} from "lucide-react";
import type { ModeChip, NavigationStep, TripRoute, TripSegment } from "@/services/api";
import { useGeocode } from "@/hooks/queries";
import { useDebounce } from "@/hooks/useDebounce";
import type { Planner, TimeMode, TravelMode, TripEnd } from "@/hooks/useTripPlanner";
import { formatClock, formatDelay, formatDistance, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useMapStore } from "@/stores/useMapStore";
import type { LngLat } from "@/types";

/* ---- Where from, where to ----------------------------------------- */

function PlaceField({
  label,
  dotClass,
  placeholder,
  end,
  planner,
  onChange,
  onUseCurrentLocation,
}: {
  label: string;
  dotClass: string;
  placeholder: string;
  end: TripEnd;
  planner: Planner;
  onChange: (end: TripEnd) => void;
  onUseCurrentLocation?: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const listId = useId();
  const query = useDebounce(end.text, 300);
  const searching = focused && !end.coords;
  const { data: results, isFetching, isError } = useGeocode(query, searching);
  const showList = searching && end.text.trim().length >= 2;

  return (
    <div className="relative">
      <div className="flex items-center gap-3 rounded-xl bg-zinc-800/70 px-3 py-2.5 ring-blue-500/60 focus-within:ring-2">
        <span className={cn("size-2.5 shrink-0 rounded-full", dotClass)} />
        <input
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded={showList}
          aria-controls={listId}
          autoComplete="off"
          value={end.text}
          placeholder={placeholder}
          onChange={(e) => onChange({ text: e.target.value, coords: null })}
          onFocus={(e) => {
            setFocused(true);
            e.target.select();
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && showList && results?.length) {
              onChange(planner.pick(results[0]));
            }
          }}
          className={cn(
            "min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none",
            end.isCurrentLocation && "text-blue-400"
          )}
        />
        {end.text ? (
          <button
            type="button"
            onClick={() => onChange({ text: "", coords: null })}
            className="text-zinc-500 hover:text-zinc-300"
            aria-label={`Clear ${label.toLowerCase()}`}
          >
            <X className="size-4" />
          </button>
        ) : (
          onUseCurrentLocation && (
            <button
              type="button"
              onClick={onUseCurrentLocation}
              className="text-zinc-500 hover:text-blue-400"
              aria-label="Use my location"
              title="Use my location"
            >
              <LocateFixed className="size-4" />
            </button>
          )
        )}
      </div>

      {showList && (
        <div
          id={listId}
          role="listbox"
          className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-zinc-700 bg-zinc-900 shadow-xl"
        >
          {results?.length ? (
            results.map((result, i) => (
              <button
                key={`${result.place_name}-${i}`}
                type="button"
                role="option"
                aria-selected={false}
                // Before blur, which would unmount the list.
                onPointerDown={(e) => {
                  e.preventDefault();
                  onChange(planner.pick(result));
                }}
                className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-zinc-800"
              >
                {result.type === "station" ? (
                  <Train className="mt-0.5 size-4 shrink-0 text-blue-400" />
                ) : result.type === "stop" ? (
                  <Bus className="mt-0.5 size-4 shrink-0 text-green-400" />
                ) : (
                  <MapPin className="mt-0.5 size-4 shrink-0 text-zinc-400" />
                )}
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-white">
                    {result.name}
                  </span>
                  <span className="block truncate text-xs text-zinc-400">
                    {result.place_name}
                  </span>
                </span>
              </button>
            ))
          ) : (
            <p className="px-3 py-3 text-sm text-zinc-400">
              {isError
                ? "Search is unavailable right now"
                : isFetching || query !== end.text
                  ? "Searching…"
                  : "No matches"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const TIME_LABELS: Record<TimeMode, string> = {
  now: "Leave now",
  leave: "Leave at",
  arrive: "Arrive by",
};

/** Local wall-clock value for a datetime-local input. */
function toInputValue(date: Date): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function TripForm({ planner }: { planner: Planner }) {
  return (
    <div className="space-y-2">
      <div className="relative space-y-2 pr-10">
        <PlaceField
          label="From"
          dotClass="bg-emerald-500"
          placeholder="Choose starting point"
          end={planner.origin}
          planner={planner}
          onChange={planner.setOrigin}
          onUseCurrentLocation={planner.userLocation ? planner.useCurrentLocation : undefined}
        />
        <PlaceField
          label="To"
          dotClass="bg-red-500"
          placeholder="Choose destination"
          end={planner.destination}
          planner={planner}
          onChange={planner.setDestination}
        />
        <button
          type="button"
          onClick={planner.swap}
          className="absolute right-0 top-1/2 -translate-y-1/2 rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          aria-label="Swap start and destination"
        >
          <ArrowUpDown className="size-4" />
        </button>
      </div>
      <div className="flex items-center gap-2">
        <Clock className="ml-2.5 size-4 shrink-0 text-zinc-500" />
        <select
          aria-label="When"
          value={planner.timeMode}
          onChange={(e) => planner.setTimeMode(e.target.value as TimeMode)}
          className="rounded-lg bg-zinc-800/70 px-2 py-1.5 text-xs font-medium text-zinc-200 focus:outline-none focus:ring-2 focus:ring-blue-500/60"
        >
          {Object.entries(TIME_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {planner.timeMode !== "now" && planner.time && (
          <input
            type="datetime-local"
            aria-label="Date and time"
            value={toInputValue(planner.time)}
            onChange={(e) => e.target.value && planner.setTime(new Date(e.target.value))}
            className="min-w-0 flex-1 rounded-lg bg-zinc-800/70 px-2 py-1 text-xs text-zinc-200 [color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-blue-500/60"
          />
        )}
      </div>
    </div>
  );
}

/* ---- Results -------------------------------------------------------- */

function Chip({ chip }: { chip: ModeChip }) {
  if (chip.type === "walk") {
    return (
      <span className="flex items-center gap-1 rounded-md bg-zinc-800 px-1.5 py-1 text-xs font-medium text-zinc-300">
        <Footprints className="size-3.5" />
        {chip.minutes}
      </span>
    );
  }
  const Icon = chip.type === "train" ? Train : Bus;
  return (
    <span
      className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-bold text-white"
      style={{ backgroundColor: chip.color }}
    >
      <Icon className="size-3.5" />
      {chip.label}
    </span>
  );
}

function RouteSummary({ route }: { route: TripRoute }) {
  const { summary } = route;
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-lg font-bold leading-tight text-white">
            {formatDuration(summary.total_duration)}
          </p>
          <p className="text-xs text-zinc-400">
            {formatClock(summary.depart_at)} to {formatClock(summary.arrive_at)}
          </p>
        </div>
        <div className="text-right text-xs text-zinc-400">
          {summary.fare && <p className="font-medium text-zinc-300">{summary.fare}</p>}
          <p>
            {!summary.transit_line
              ? "On foot"
              : summary.num_transfers
                ? `${summary.num_transfers} transfer${summary.num_transfers > 1 ? "s" : ""}`
                : "Direct"}
          </p>
          <p>{formatDistance(summary.total_walking_distance)} walking</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {route.mode_chips.map((chip, i) => (
          <span key={i} className="flex items-center gap-1">
            {i > 0 && <span className="text-zinc-600">›</span>}
            <Chip chip={chip} />
          </span>
        ))}
        {summary.realtime && (
          <span className="ml-1 flex items-center gap-1 text-[11px] font-medium text-green-400">
            <span className="size-1.5 rounded-full bg-green-400" /> Live
          </span>
        )}
      </div>
    </>
  );
}

const CARD = "w-full rounded-2xl border p-3 text-left";

function Notice({ children, busy }: { children: React.ReactNode; busy?: boolean }) {
  return (
    <p className="flex items-center justify-center gap-2 px-1 py-6 text-center text-sm text-zinc-400">
      {busy && <Loader2 className="size-4 animate-spin" />}
      {children}
    </p>
  );
}

const MODES: Array<{ id: TravelMode; label: string; icon: typeof Bus }> = [
  { id: "transit", label: "Transit", icon: Train },
  { id: "driving", label: "Drive", icon: Car },
  { id: "walking", label: "Walk", icon: Footprints },
];

export function TripResults({ planner }: { planner: Planner }) {
  const { transit, driving, walking, simple, mode, routes, route } = planner;
  if (!planner.hasEnds) {
    return <Notice>Enter a start and destination to see routes.</Notice>;
  }

  const durations: Record<TravelMode, number | undefined> = {
    transit: routes[0]?.summary.total_duration,
    driving: driving.data?.success ? driving.data.duration : undefined,
    walking: walking.data?.success ? walking.data.duration : undefined,
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-1 rounded-xl bg-zinc-800/50 p-1" role="group" aria-label="Travel mode">
        {MODES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => planner.setMode(id)}
            aria-pressed={mode === id}
            aria-label={label}
            className={cn(
              "flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-[11px] font-medium",
              mode === id ? "bg-zinc-700 text-white" : "text-zinc-400 hover:text-zinc-200"
            )}
          >
            <Icon className="size-4" />
            {durations[id] === undefined ? label : formatDuration(durations[id])}
          </button>
        ))}
      </div>

      {mode === "transit" ? (
        transit.isLoading ? (
          <Notice busy>Finding routes…</Notice>
        ) : !routes.length ? (
          <div>
            <Notice>
              {transit.isError
                ? "Couldn't reach the trip planner."
                : transit.data?.error ?? "No transit route found."}
            </Notice>
            <button
              onClick={() => transit.refetch()}
              className="mx-auto block rounded-lg bg-zinc-800 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-700"
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            {routes.map((r) => (
              <button
                key={r.id}
                onClick={() => planner.openRoute(r.id)}
                className={cn(
                  CARD,
                  r === route
                    ? "border-blue-500/60 bg-blue-500/10"
                    : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-600"
                )}
              >
                <RouteSummary route={r} />
              </button>
            ))}
            {transit.data?.source === "schedule" && route?.summary.transit_line && (
              <p className="text-center text-[11px] text-zinc-500">
                Times from the published schedule
              </p>
            )}
          </>
        )
      ) : simple.isLoading ? (
        <Notice busy>Calculating…</Notice>
      ) : simple.data?.success ? (
        <>
          <div className={cn(CARD, "border-zinc-800 bg-zinc-900/60")}>
            <p className="text-lg font-bold leading-tight text-white">
              {formatDuration(simple.data.duration)}
            </p>
            <p className="text-xs text-zinc-400">
              {formatDistance(simple.data.distance)}
              {mode === "driving" && " in current traffic"}
            </p>
          </div>
          <StepDirections steps={simple.data.steps} />
        </>
      ) : (
        <Notice>{simple.data?.error ?? "No route found."}</Notice>
      )}
    </div>
  );
}

/* ---- Step by step ----------------------------------------------------- */

function useFocusMap() {
  const map = useMapStore((s) => s.mapInstance);
  return (center: LngLat) => map?.flyTo({ center, zoom: 16.5, pitch: 45, speed: 1.4 });
}

function stepIcon({ type, modifier }: NavigationStep) {
  if (type === "arrive") return Flag;
  if (modifier?.includes("left")) return CornerUpLeft;
  if (modifier?.includes("right")) return CornerUpRight;
  return ArrowUp;
}

function StepDirections({ steps }: { steps: NavigationStep[] }) {
  const focus = useFocusMap();
  return (
    <ol className="space-y-0.5">
      {steps.map((step, i) => {
        const Icon = stepIcon(step);
        return (
          <li key={i}>
            <button
              onClick={() => focus(step.location)}
              className="flex w-full items-start gap-2 rounded-lg px-1.5 py-1 text-left hover:bg-zinc-800/70"
            >
              <Icon className="mt-0.5 size-3.5 shrink-0 text-zinc-500" />
              <span className="flex-1 text-xs text-zinc-300">{step.instruction}</span>
              {step.distance > 0 && (
                <span className="shrink-0 text-[11px] text-zinc-500">
                  {formatDistance(step.distance)}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Disclosure({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="mt-1.5">
      <summary className="cursor-pointer select-none text-xs font-medium text-blue-400 hover:text-blue-300">
        {label}
      </summary>
      <div className="mt-1.5">{children}</div>
    </details>
  );
}

const time = (unix?: number) =>
  unix ? (
    <span className="shrink-0 text-xs tabular-nums text-zinc-400">{formatClock(unix)}</span>
  ) : null;

function RideDetails({ segment }: { segment: TripSegment }) {
  const between = segment.stops?.slice(1, -1) ?? [];
  const count = segment.num_stops ?? between.length + 1;
  return (
    <>
      <div className="flex justify-between gap-2">
        <p className="text-sm font-semibold text-white">{segment.from.name}</p>
        {time(segment.departure_time)}
      </div>
      <p className="mt-1 text-sm text-zinc-200">{segment.instruction}</p>
      {segment.realtime && (
        <p className="mt-0.5 text-xs font-medium text-green-400">
          Live: {formatDelay(segment.delay_seconds ?? 0).toLowerCase()}
        </p>
      )}
      {segment.later_departures?.length ? (
        <p className="mt-0.5 text-xs text-zinc-500">
          Then at {segment.later_departures.map(formatClock).join(", ")}
        </p>
      ) : null}
      {segment.alerts?.map((alert) => (
        <details key={alert.id} className="mt-1.5 rounded-lg bg-amber-500/10 px-2 py-1.5">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-amber-300">
            <AlertTriangle className="size-3.5 shrink-0" /> {alert.title}
          </summary>
          <p className="mt-1 whitespace-pre-line text-xs text-amber-100/80">
            {alert.description}
          </p>
        </details>
      ))}
      {between.length ? (
        <Disclosure label={`Ride ${count} stops, ${formatDuration(segment.duration)}`}>
          <ul className="space-y-1 border-l border-zinc-700 pl-3">
            {between.map((stop, i) => (
              <li key={i} className="flex justify-between gap-2 text-xs text-zinc-400">
                <span>{stop.name}</span>
                {time(stop.time)}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : (
        <p className="mt-1 text-xs text-zinc-500">
          Ride {count} {count === 1 ? "stop" : "stops"}, {formatDuration(segment.duration)}
        </p>
      )}
      <div className="mt-2 flex justify-between gap-2">
        <p className="text-sm text-zinc-200">
          Get off at <span className="font-semibold text-white">{segment.to.name}</span>
        </p>
        {time(segment.arrival_time)}
      </div>
    </>
  );
}

export function TripSteps({ planner }: { planner: Planner }) {
  const focus = useFocusMap();
  const { route, destination } = planner;
  if (!route) return null;
  const { segments, summary } = route;

  return (
    <div className="space-y-4">
      <div className={cn(CARD, "border-zinc-800 bg-zinc-900/60")}>
        <RouteSummary route={route} />
      </div>
      <ol>
        {segments.map((segment, i) => {
          const walk = segment.type === "walk";
          const Icon = walk ? Footprints : segment.vehicle_type === "CTrain" ? Train : Bus;
          const next = segments[i + 1];
          const wait =
            next?.departure_time && segment.arrival_time
              ? next.departure_time - segment.arrival_time
              : 0;
          return (
            <li key={i} className="flex gap-3">
              <div className="flex flex-col items-center">
                <button
                  onClick={() => focus(segment.from.coordinates)}
                  aria-label={`Show ${segment.from.name} on the map`}
                  className={cn(
                    "flex size-9 shrink-0 items-center justify-center rounded-full text-white",
                    walk && "bg-zinc-800 text-zinc-300"
                  )}
                  style={walk ? undefined : { backgroundColor: segment.color }}
                >
                  <Icon className="size-4" />
                </button>
                <span
                  className={cn("my-1 w-1 flex-1 rounded", walk && "bg-zinc-700")}
                  style={walk ? undefined : { backgroundColor: segment.color }}
                />
              </div>
              <div className="min-w-0 flex-1 pb-4 pt-1">
                {walk ? (
                  <>
                    <div className="flex justify-between gap-2">
                      <p className="text-sm font-medium text-white">{segment.instruction}</p>
                      {time(segment.departure_time)}
                    </div>
                    {segment.duration > 0 && (
                      <p className="text-xs text-zinc-500">
                        About {formatDuration(segment.duration)}
                      </p>
                    )}
                    {!!segment.steps?.length && (
                      <Disclosure label="Walking directions">
                        <StepDirections steps={segment.steps} />
                      </Disclosure>
                    )}
                  </>
                ) : (
                  <RideDetails segment={segment} />
                )}
                {wait >= 60 && (
                  <p className="mt-2 text-xs text-zinc-500">Wait {formatDuration(wait)}</p>
                )}
              </div>
            </li>
          );
        })}
        <li className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-red-500 text-white">
            <Flag className="size-4" />
          </span>
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-white">
            Arrive at {destination.text}
          </p>
          {time(summary.arrive_at)}
        </li>
      </ol>
    </div>
  );
}

export function BackButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="-ml-1 rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800"
      aria-label="Back to routes"
    >
      <ArrowLeft className="size-4" />
    </button>
  );
}
