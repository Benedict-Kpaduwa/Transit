import { inkOn } from "@/lib/ink";
import { useId, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Accessibility,
  Briefcase,
  Bus,
  Car,
  Clock,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Footprints,
  Home,
  Loader2,
  LocateFixed,
  MapPin,
  Star,
  Train,
  X,
} from "lucide-react";
import { fromCityTime, toCityTime } from "@/lib/city";
import type { ModeChip, NavigationStep, TripRoute, TripSegment } from "@/services/api";
import { useGeocode } from "@/hooks/queries";
import { useDebounce } from "@/hooks/useDebounce";
import type { Planner, TimeMode, TravelMode, TripEnd } from "@/hooks/useTripPlanner";
import { formatClock, formatDelay, formatDistance, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import PunctualityNote from "@/components/punctuality-note";
import { useMapStore } from "@/stores/useMapStore";
import { useSavedStore } from "@/stores/useSavedStore";
import type { LngLat } from "@/types";

/* ---- Where from, where to ----------------------------------------- */

interface Choice {
  name: string;
  detail: string;
  icon: typeof Bus;
  tint: string;
  end: TripEnd;
}

const DROPDOWN =
  "absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-zinc-600 bg-zinc-900 shadow-xl";

const showItem = (item: HTMLElement | null) => item?.scrollIntoView({ block: "nearest" });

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
  const [active, setActive] = useState(-1);
  const listId = useId();
  const query = useDebounce(end.text, 300);
  const searching = focused && !end.coords;
  const { data: results, isFetching, isError } = useGeocode(query, searching);
  const typed = end.text.trim().length >= 2;
  const { home, work, stops } = useSavedStore();

  const choices: Choice[] = !searching
    ? []
    : typed
      ? (results ?? []).map((result) => ({
          name: result.name,
          detail: result.place_name,
          ...(result.type === "station"
            ? { icon: Train, tint: "text-blue-400" }
            : result.type === "stop"
              ? { icon: Bus, tint: "text-green-400" }
              : { icon: MapPin, tint: "text-zinc-400" }),
          end: planner.pick(result),
        }))
      : end.text.trim()
        ? []
        : [
            ...(home ? [{ ...home, name: "Home", detail: home.name, icon: Home }] : []),
            ...(work ? [{ ...work, name: "Work", detail: work.name, icon: Briefcase }] : []),
            ...stops.map((s) => ({
              name: s.name,
              coordinates: s.coords,
              detail: s.kind === "station" ? "Saved station" : "Saved stop",
              icon: Star,
            })),
          ].map(({ coordinates: [lng, lat], ...place }) => ({
            ...place,
            tint: "text-amber-400",
            end: { text: place.name, coords: { lng, lat } },
          }));
  const expanded = choices.length > 0;
  const looking = isFetching || query !== end.text;
  const message =
    !searching || !typed || expanded
      ? null
      : isError
        ? "Search is unavailable right now"
        : looking
          ? "Searching…"
          : "No matches";

  const choose = (choice: Choice) => {
    setActive(-1);
    onChange(choice.end);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (!expanded) return;
    const last = choices.length - 1;
    if (event.key === "ArrowDown") setActive(active >= last ? 0 : active + 1);
    else if (event.key === "ArrowUp") setActive(active <= 0 ? last : active - 1);
    else if (event.key === "Enter" && (choices[active] || typed)) {
      choose(choices[active] ?? choices[0]);
    } else if (event.key === "Escape") setFocused(false);
    else return;
    // Escape closes the list, and only then the panel.
    event.preventDefault();
  };

  return (
    <div className="relative">
      <div className="flex items-center gap-3 rounded-xl bg-zinc-800/70 px-3 py-2.5 ring-blue-500 focus-within:ring-2">
        <span className={cn("size-2.5 shrink-0 rounded-full", dotClass)} />
        <input
          type="text"
          role="combobox"
          aria-label={label}
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={choices[active] && `${listId}-${active}`}
          autoComplete="off"
          value={end.text}
          placeholder={placeholder}
          onChange={(e) => {
            setFocused(true);
            setActive(-1);
            onChange({ text: e.target.value, coords: null });
          }}
          onFocus={(e) => {
            setFocused(true);
            e.target.select();
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={onKeyDown}
          className={cn(
            "min-w-0 flex-1 bg-transparent text-sm text-white placeholder:text-zinc-400 focus:outline-none",
            end.isCurrentLocation && "text-blue-400"
          )}
        />
        {end.text ? (
          <button
            type="button"
            onClick={() => onChange({ text: "", coords: null })}
            className="-m-2 rounded-lg p-2 text-zinc-400 hover:text-zinc-200"
            aria-label={`Clear ${label.toLowerCase()}`}
          >
            <X className="size-4" />
          </button>
        ) : (
          onUseCurrentLocation && (
            <button
              type="button"
              onClick={onUseCurrentLocation}
              className="-m-2 rounded-lg p-2 text-zinc-400 hover:text-blue-400"
              aria-label="Use my location"
              title="Use my location"
            >
              <LocateFixed className="size-4" />
            </button>
          )
        )}
      </div>

      <p role="status" className="sr-only">
        {message ??
          (expanded && !looking
            ? `${choices.length} ${choices.length === 1 ? "suggestion" : "suggestions"}`
            : "")}
      </p>
      {message && (
        <p aria-hidden className={cn(DROPDOWN, "px-3 py-3 text-sm text-zinc-400")}>
          {message}
        </p>
      )}
      {expanded && (
        <ul id={listId} role="listbox" aria-label={`${label}: suggestions`} className={DROPDOWN}>
          {choices.map(({ icon: Icon, ...choice }, i) => (
            <li
              key={`${choice.name}-${choice.detail}-${i}`}
              id={`${listId}-${i}`}
              ref={i === active ? showItem : undefined}
              role="option"
              aria-selected={i === active}
              // Keeps focus in the field; losing it would take the list away.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose({ icon: Icon, ...choice })}
              className={cn(
                "flex cursor-pointer items-start gap-3 px-3 py-2.5 hover:bg-zinc-800",
                i === active && "bg-zinc-700 hover:bg-zinc-700"
              )}
            >
              <Icon className={cn("mt-0.5 size-4 shrink-0", choice.tint)} />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-white">{choice.name}</span>
                <span className="block truncate text-xs text-zinc-300">{choice.detail}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const TIME_LABELS: Record<TimeMode, string> = {
  now: "Leave now",
  leave: "Leave at",
  arrive: "Arrive by",
};

export function TripForm({ planner }: { planner: Planner }) {
  const { stepFree, setStepFree } = useSavedStore();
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
      <div className="flex flex-wrap items-center gap-2">
        <Clock className="ml-2.5 size-4 shrink-0 text-zinc-400" />
        <select
          aria-label="When"
          value={planner.timeMode}
          onChange={(e) => planner.setTimeMode(e.target.value as TimeMode)}
          className="rounded-lg bg-zinc-800/70 px-2 py-1.5 text-xs font-medium text-zinc-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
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
            value={toCityTime(planner.time)}
            onChange={(e) => e.target.value && planner.setTime(fromCityTime(e.target.value))}
            className="min-w-0 flex-1 rounded-lg bg-zinc-800/70 px-2 py-1.5 text-xs text-zinc-200 [color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        )}
        <label
          className={cn(
            "ml-auto flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium focus-within:ring-2 focus-within:ring-blue-500",
            stepFree ? "bg-blue-600 text-white" : "bg-zinc-800/70 text-zinc-300"
          )}
        >
          <input
            type="checkbox"
            checked={stepFree}
            onChange={(e) => setStepFree(e.target.checked)}
            className="sr-only"
          />
          <Accessibility className="size-3.5" /> Step-free
        </label>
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
      className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-bold"
      style={{ backgroundColor: chip.color, color: chip.color && inkOn(chip.color) }}
    >
      <Icon className="size-3.5" />
      {chip.label}
    </span>
  );
}

/** Whether every vehicle and stop of a trip is accessible, as far as is known. */
function stepFreeStatus(route: TripRoute): boolean | null {
  const flags = route.segments.filter((s) => s.type === "transit").map((s) => s.step_free);
  if (!flags.length) return null;
  if (flags.includes(false)) return false;
  return flags.every((f) => f === true) ? true : null;
}

function RouteSummary({ route }: { route: TripRoute }) {
  const { summary } = route;
  const wanted = useSavedStore((s) => s.stepFree);
  const stepFree = stepFreeStatus(route);
  return (
    <>
      <div className="flex items-start justify-between gap-3 narrow:flex-wrap">
        <div>
          <p className="text-lg font-bold leading-tight text-white">
            {formatDuration(summary.total_duration)}
          </p>
          <p className="text-xs text-zinc-400">
            {formatClock(summary.depart_at)} to {formatClock(summary.arrive_at)}
          </p>
        </div>
        <div className="text-right text-xs text-zinc-400 narrow:text-left">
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
            {i > 0 && <span className="text-zinc-400">›</span>}
            <Chip chip={chip} />
          </span>
        ))}
        {summary.realtime && (
          <span className="ml-1 flex items-center gap-1 text-xs font-medium text-green-400">
            <span className="size-1.5 rounded-full bg-green-400" /> Live
          </span>
        )}
        {summary.transit_line && stepFree && (
          <span
            className="ml-1 flex items-center gap-1 text-xs font-medium text-blue-300"
            title="Every vehicle and stop on this trip is listed as accessible"
          >
            <Accessibility className="size-3.5" /> Step-free
          </span>
        )}
      </div>
      {wanted && summary.transit_line && !stepFree && (
        <p className="mt-1.5 text-xs text-amber-300">
          {stepFree === false
            ? "Part of this trip isn't step-free"
            : "Step-free access isn't confirmed for this trip"}
        </p>
      )}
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

/** The outcome in a few words, read out when it arrives. */
function outcome({ hasEnds, mode, transit, simple, routes }: Planner): string {
  if (!hasEnds) return "";
  if (mode !== "transit") {
    if (simple.isLoading) return "Finding directions";
    return simple.data?.success ? formatDuration(simple.data.duration) : "No route found";
  }
  if (transit.isLoading) return "Finding routes";
  if (!routes.length) return "No routes found";
  const best = formatDuration(routes[0].summary.total_duration);
  return routes.length === 1 ? `1 route found, ${best}` : `${routes.length} routes found, the first takes ${best}`;
}

export function TripResults({ planner }: { planner: Planner }) {
  return (
    <>
      <p role="status" className="sr-only">
        {outcome(planner)}
      </p>
      <Results planner={planner} />
    </>
  );
}

function Results({ planner }: { planner: Planner }) {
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
            className={cn(
              "flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 text-xs font-medium",
              mode === id ? "bg-zinc-700 text-white" : "text-zinc-400 hover:text-zinc-200"
            )}
          >
            <Icon className="size-4" />
            {label}
            <span className="h-4">
              {durations[id] === undefined ? "" : formatDuration(durations[id])}
            </span>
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
              <p className="text-center text-xs text-zinc-400">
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
              <Icon className="mt-0.5 size-3.5 shrink-0 text-zinc-400" />
              <span className="flex-1 text-xs text-zinc-300">{step.instruction}</span>
              {step.distance > 0 && (
                <span className="shrink-0 text-xs text-zinc-400">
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
      <div className="flex justify-between gap-2 narrow:flex-wrap">
        <p className="text-sm font-semibold text-white">{segment.from.name}</p>
        {time(segment.departure_time)}
      </div>
      <p className="mt-1 text-sm text-zinc-200">{segment.instruction}</p>
      {segment.realtime && (
        <p className="mt-0.5 text-xs font-medium text-green-400">
          Live: {formatDelay(segment.delay_seconds ?? 0).toLowerCase()}
        </p>
      )}
      <PunctualityNote route={segment.route_short_name} className="mt-0.5 text-xs text-zinc-400" />
      {segment.step_free === false && (
        <p className="mt-0.5 text-xs text-amber-300">Not step-free</p>
      )}
      {segment.later_departures?.length ? (
        <p className="mt-0.5 text-xs text-zinc-400">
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
        <p className="mt-1 text-xs text-zinc-400">
          Ride {count} {count === 1 ? "stop" : "stops"}, {formatDuration(segment.duration)}
        </p>
      )}
      <div className="mt-2 flex justify-between gap-2 narrow:flex-wrap">
        <p className="text-sm text-zinc-200">
          Get off at <span className="font-semibold text-white">{segment.to.name}</span>
        </p>
        {time(segment.arrival_time)}
      </div>
    </>
  );
}

export function TripSteps({
  route,
  destination,
  currentLeg,
}: {
  route: TripRoute;
  destination: string;
  /** Set while being guided: earlier legs are dimmed, this one marked. */
  currentLeg?: number;
}) {
  const focus = useFocusMap();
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
          const past = currentLeg !== undefined && i < currentLeg;
          const wait =
            next?.departure_time && segment.arrival_time
              ? next.departure_time - segment.arrival_time
              : 0;
          return (
            <li
              key={i}
              aria-current={i === currentLeg ? "step" : undefined}
              className="flex gap-3"
            >
              {/* The words stay readable; only the colours fade. */}
              <div className={cn("flex flex-col items-center", past && "opacity-45")}>
                <button
                  onClick={() => focus(segment.from.coordinates)}
                  aria-label={`Show ${segment.from.name} on the map`}
                  className={cn(
                    "flex size-9 shrink-0 items-center justify-center rounded-full text-white",
                    walk && "bg-zinc-800 text-zinc-300"
                  )}
                  style={
                    walk || !segment.color
                      ? undefined
                      : { backgroundColor: segment.color, color: inkOn(segment.color) }
                  }
                >
                  <Icon className="size-4" />
                </button>
                <span
                  className={cn("my-1 w-1 flex-1 rounded", walk && "bg-zinc-700")}
                  style={walk ? undefined : { backgroundColor: segment.color }}
                />
              </div>
              <div className="min-w-0 flex-1 pb-4 pt-1">
                {past && <p className="text-xs font-medium text-zinc-400">Done</p>}
                {walk ? (
                  <>
                    <div className="flex justify-between gap-2 narrow:flex-wrap">
                      <p className="text-sm font-medium text-white">{segment.instruction}</p>
                      {time(segment.departure_time)}
                    </div>
                    {segment.duration > 0 && (
                      <p className="text-xs text-zinc-400">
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
                  <p className="mt-2 text-xs text-zinc-400">Wait {formatDuration(wait)}</p>
                )}
              </div>
            </li>
          );
        })}
        <li className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-red-600 text-white">
            <Flag className="size-4" />
          </span>
          <p className="min-w-0 flex-1 text-sm font-semibold text-white">
            Arrive at {destination}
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
      className="-ml-1 rounded-lg p-2 text-zinc-400 hover:bg-zinc-800"
      aria-label="Back to routes"
    >
      <ArrowLeft className="size-4" />
    </button>
  );
}
