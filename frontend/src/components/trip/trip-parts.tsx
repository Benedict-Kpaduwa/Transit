import { inkOn } from "@/lib/ink";
import { useId, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  Accessibility,
  Ban,
  Bike,
  Briefcase,
  Bus,
  CheckCircle2,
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
  SquareParking,
  Star,
  Train,
  X,
} from "lucide-react";
import { fromCityTime, RAIL, toCityTime } from "@/lib/city";
import type { Connection, ModeChip, NavigationStep, TripRoute, TripSegment } from "@/services/api";
import { useGeocode } from "@/hooks/queries";
import { useDebounce } from "@/hooks/useDebounce";
import type { AvoidedRoute, Planner, TimeMode, TravelMode, TripEnd } from "@/hooks/useTripPlanner";
import { formatClock, formatDelay, formatDistance, formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";
import PunctualityNote from "@/components/punctuality-note";
import { useMapStore } from "@/stores/useMapStore";
import { useSavedStore } from "@/stores/useSavedStore";
import type { LngLat } from "@/types";
import { plural, t } from "@/lib/i18n";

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
  clearLabel,
  dotClass,
  placeholder,
  end,
  planner,
  onChange,
  onUseCurrentLocation,
}: {
  label: string;
  clearLabel: string;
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
            ...(home ? [{ ...home, name: t("Home"), detail: home.name, icon: Home }] : []),
            ...(work ? [{ ...work, name: t("Work"), detail: work.name, icon: Briefcase }] : []),
            ...stops.map((s) => ({
              name: s.name,
              coordinates: s.coords,
              detail: s.kind === "station" ? t("Saved station") : t("Saved stop"),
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
        ? t("Search is unavailable right now")
        : looking
          ? t("Searching…")
          : t("No matches");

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
            aria-label={clearLabel}
          >
            <X className="size-4" />
          </button>
        ) : (
          onUseCurrentLocation && (
            <button
              type="button"
              onClick={onUseCurrentLocation}
              className="-m-2 rounded-lg p-2 text-zinc-400 hover:text-blue-400"
              aria-label={t("Use my location")}
              title={t("Use my location")}
            >
              <LocateFixed className="size-4" />
            </button>
          )
        )}
      </div>

      <p role="status" className="sr-only">
        {message ??
          (expanded && !looking
            ? plural(choices.length, "{n} suggestion", "{n} suggestions")
            : "")}
      </p>
      {message && (
        <p aria-hidden className={cn(DROPDOWN, "px-3 py-3 text-sm text-zinc-400")}>
          {message}
        </p>
      )}
      {expanded && (
        <ul id={listId} role="listbox" aria-label={t("{field}: suggestions", { field: label })} className={DROPDOWN}>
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
  now: t("Leave now"),
  leave: t("Leave at"),
  arrive: t("Arrive by"),
};

export function TripForm({ planner }: { planner: Planner }) {
  const { stepFree, setStepFree } = useSavedStore();
  return (
    <div className="space-y-2">
      <div className="relative space-y-2 pr-10">
        <PlaceField
          label={t("From")}
          clearLabel={t("Clear start")}
          dotClass="bg-emerald-500"
          placeholder={t("Choose starting point")}
          end={planner.origin}
          planner={planner}
          onChange={planner.setOrigin}
          onUseCurrentLocation={planner.userLocation ? planner.useCurrentLocation : undefined}
        />
        <PlaceField
          label={t("To")}
          clearLabel={t("Clear destination")}
          dotClass="bg-red-500"
          placeholder={t("Choose destination")}
          end={planner.destination}
          planner={planner}
          onChange={planner.setDestination}
        />
        <button
          type="button"
          onClick={planner.swap}
          className="absolute right-0 top-1/2 -translate-y-1/2 rounded-lg p-2 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          aria-label={t("Swap start and destination")}
        >
          <ArrowUpDown className="size-4" />
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Clock className="ml-2.5 size-4 shrink-0 text-zinc-400" />
        <select
          aria-label={t("When")}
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
            aria-label={t("Date and time")}
            value={toCityTime(planner.time)}
            onChange={(e) => e.target.value && planner.setTime(fromCityTime(e.target.value))}
            className="min-w-48 flex-1 rounded-lg bg-zinc-800/70 px-2 py-1.5 text-xs text-zinc-200 [color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-blue-500"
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
          <Accessibility className="size-3.5" /> {t("Step-free")}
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
  if (chip.type === "drive" || chip.type === "bike") {
    const Icon = chip.type === "drive" ? Car : Bike;
    return (
      <span
        className={cn(
          "flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-bold text-white",
          chip.type === "drive" ? "bg-blue-700" : "bg-teal-700"
        )}
      >
        <Icon className="size-3.5" role="img" aria-label={chip.type === "drive" ? t("Drive") : t("Bike")} />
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
      {chip.label && t(chip.label)}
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

/** The change most likely to go wrong, if any is. */
function worstConnection(route: TripRoute): Connection | null {
  const worrying = route.segments
    .flatMap((s) => s.connection ?? [])
    .filter((c) => c.level === "tight" || c.level === "risky");
  // Unknown odds with little time count as an even chance.
  return worrying.sort((a, b) => (a.percent ?? 50) - (b.percent ?? 50))[0] ?? null;
}

/** What is unusual about a trip: a line that's down, or a change that may not work. */
function Warnings({ route }: { route: TripRoute }) {
  const connection = worstConnection(route);
  const { avoids = [], disrupted = [] } = route;
  return (
    <>
      {avoids.length > 0 && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-green-400">
          <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden />
          {t("Goes around the disruption on {routes}", { routes: avoids.join(", ") })}
        </p>
      )}
      {disrupted.length > 0 && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs font-medium text-red-300">
          <AlertTriangle className="mt-px size-3.5 shrink-0" aria-hidden />
          {t("Disrupted: part of {routes} isn't running", { routes: disrupted.join(", ") })}
        </p>
      )}
      {connection && !disrupted.length && (
        <p className="mt-1.5 flex items-start gap-1.5 text-xs text-amber-300">
          <Clock className="mt-px size-3.5 shrink-0" aria-hidden />
          {connection.percent === null
            ? t("Tight change: {time}", { time: spareTime(connection) })
            : connection.level === "risky"
              ? t("Risky change: works about {percent}% of the time", { percent: connection.percent })
              : t("Tight change: works about {percent}% of the time", { percent: connection.percent })}
        </p>
      )}
    </>
  );
}

const spareTime = ({ spare_seconds }: Connection) =>
  spare_seconds < 60 ? t("under a minute") : formatDuration(spare_seconds);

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
            {t("{start} to {end}", {
              start: formatClock(summary.depart_at),
              end: formatClock(summary.arrive_at),
            })}
          </p>
        </div>
        <div className="text-right text-xs text-zinc-400 narrow:text-left">
          {summary.fare && <p className="font-medium text-zinc-300">{summary.fare}</p>}
          <p>
            {!summary.transit_line
              ? route.segments.some((s) => s.type === "bike") ? t("By bike") : t("On foot")
              : summary.num_transfers
                ? plural(summary.num_transfers, "{n} transfer", "{n} transfers")
                : t("Direct")}
          </p>
          {summary.total_walking_distance > 0 && (
            <p>{t("{distance} walking", { distance: formatDistance(summary.total_walking_distance) })}</p>
          )}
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
            <span className="size-1.5 rounded-full bg-green-400" /> {t("Live")}
          </span>
        )}
        {summary.transit_line && stepFree && (
          <span
            className="ml-1 flex items-center gap-1 text-xs font-medium text-blue-300"
            title={t("Every vehicle and stop on this trip is listed as accessible")}
          >
            <Accessibility className="size-3.5" /> {t("Step-free")}
          </span>
        )}
      </div>
      <Warnings route={route} />
      {wanted && summary.transit_line && !stepFree && (
        <p className="mt-1.5 text-xs text-amber-300">
          {stepFree === false
            ? t("Part of this trip isn't step-free")
            : t("Step-free access isn't confirmed for this trip")}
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
  { id: "transit", label: t("Transit"), icon: Train },
  { id: "park-ride", label: t("Park & ride"), icon: SquareParking },
  { id: "cycling", label: t("Bike"), icon: Bike },
  { id: "driving", label: t("Drive"), icon: Car },
  { id: "walking", label: t("Walk"), icon: Footprints },
];

/** The outcome in a few words, read out when it arrives. */
function outcome({ hasEnds, hasRoutes, isLoading, simple, routes }: Planner): string {
  if (!hasEnds) return "";
  if (!hasRoutes) {
    if (simple.isLoading) return t("Finding directions");
    return simple.data?.success ? formatDuration(simple.data.duration) : t("No route found");
  }
  if (isLoading) return t("Finding routes");
  if (!routes.length) return t("No routes found");
  const best = formatDuration(routes[0].summary.total_duration);
  return plural(routes.length, "{n} route found, {time}", "{n} routes found, the first takes {time}", { time: best });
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
  const { transit, simple, mode, routes, route, durations, avoided } = planner;
  if (!planner.hasEnds) {
    return <Notice>{t("Enter a start and destination to see routes.")}</Notice>;
  }

  return (
    <div className="space-y-3">
      <div className="flex gap-0.5 rounded-xl bg-zinc-800/50 p-1 narrow:flex-wrap" role="group" aria-label={t("Travel mode")}>
        {MODES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => planner.setMode(id)}
            aria-pressed={mode === id}
            className={cn(
              "flex min-w-0 flex-auto flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-center text-xs font-medium",
              mode === id ? "bg-zinc-700 text-white" : "text-zinc-400 hover:text-zinc-200"
            )}
          >
            <Icon className="size-4" />
            {label}
            <span className="min-h-4">
              {durations[id] === undefined ? "" : formatDuration(durations[id])}
            </span>
          </button>
        ))}
      </div>

      {avoided.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={t("Routes to avoid")}>
          {avoided.map(({ id, label }) => (
            <li key={id}>
              <button
                onClick={() => planner.allowRoute(id)}
                className="flex items-center gap-1.5 rounded-full bg-zinc-800 py-1.5 pl-3 pr-2 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                aria-label={t("Without {route}. Press to allow it again", { route: label })}
              >
                {t("Without {route}", { route: label })} <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {planner.hasRoutes ? (
        planner.isLoading ? (
          <Notice busy>{t("Finding routes…")}</Notice>
        ) : !routes.length ? (
          <div>
            <Notice>
              {transit.isError
                ? t("Couldn't reach the trip planner.")
                : transit.data?.error ?? t("No transit route found.")}
            </Notice>
            <button
              onClick={() => transit.refetch()}
              className="mx-auto block rounded-lg bg-zinc-800 px-4 py-2 text-xs font-semibold text-white hover:bg-zinc-700"
            >
              {t("Try again")}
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
                {t("Times from the published schedule")}
              </p>
            )}
          </>
        )
      ) : simple.isLoading ? (
        <Notice busy>{t("Calculating…")}</Notice>
      ) : simple.data?.success ? (
        <>
          <div className={cn(CARD, "border-zinc-800 bg-zinc-900/60")}>
            <p className="text-lg font-bold leading-tight text-white">
              {formatDuration(simple.data.duration)}
            </p>
            <p className="text-xs text-zinc-400">
              {mode === "driving"
                ? t("{distance} in current traffic", { distance: formatDistance(simple.data.distance) })
                : formatDistance(simple.data.distance)}
            </p>
          </div>
          <StepDirections steps={simple.data.steps} />
        </>
      ) : (
        <Notice>{simple.data?.error ?? t("No route found.")}</Notice>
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

/** How likely the change to this vehicle is to work, and what happens if it doesn't. */
function ConnectionNote({ connection }: { connection: Connection }) {
  const { percent, level, next_departure } = connection;
  if (percent === null && level === null) return null;
  const fine = level === "likely";
  return (
    <div
      className={cn(
        "mb-2 rounded-lg px-2 py-1.5 text-xs",
        fine ? "bg-zinc-800/70 text-zinc-300" : "bg-amber-500/10 text-amber-200"
      )}
    >
      <p className="font-medium">
        {percent === null
          ? t("Tight change: {time} to spare", { time: spareTime(connection) })
          : t("This change works about {percent}% of the time, with {time} to spare", {
              percent,
              time: spareTime(connection),
            })}
      </p>
      {!fine && next_departure && (
        <p>{t("If you miss it, the next one leaves at {time}", { time: formatClock(next_departure) })}</p>
      )}
      {percent !== null && (
        <p className={fine ? "text-zinc-400" : "text-amber-100/80"}>
          {t("Going by how late these routes ran in the last 4 weeks")}
        </p>
      )}
    </div>
  );
}

const rideLabel = (s: TripSegment) =>
  s.vehicle_type === "CTrain" || s.line
    ? s.line ?? RAIL
    : t("Route {route}", { route: s.route_short_name ?? "" });

function RideDetails({
  segment,
  onAvoid,
}: {
  segment: TripSegment;
  onAvoid?: (route: AvoidedRoute) => void;
}) {
  const between = segment.stops?.slice(1, -1) ?? [];
  const stops = segment.num_stops ?? between.length + 1;
  const ride = plural(stops, "Ride {n} stop, {time}", "Ride {n} stops, {time}", {
    time: formatDuration(segment.duration),
  });
  return (
    <>
      {segment.connection && <ConnectionNote connection={segment.connection} />}
      <div className="flex justify-between gap-2 narrow:flex-wrap">
        <p className="text-sm font-semibold text-white">{segment.from.name}</p>
        {time(segment.departure_time)}
      </div>
      <p className="mt-1 text-sm text-zinc-200">{segment.instruction}</p>
      {segment.realtime && (
        <p className="mt-0.5 text-xs font-medium text-green-400">
          {t("Live: {delay}", { delay: formatDelay(segment.delay_seconds ?? 0).toLowerCase() })}
        </p>
      )}
      <PunctualityNote route={segment.route_short_name} className="mt-0.5 text-xs text-zinc-400" />
      {segment.step_free === false && (
        <p className="mt-0.5 text-xs text-amber-300">{t("Not step-free")}</p>
      )}
      {segment.later_departures?.length ? (
        <p className="mt-0.5 text-xs text-zinc-400">
          {t("Then at {times}", { times: segment.later_departures.map(formatClock).join(", ") })}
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
      {onAvoid && segment.route_id && !!segment.alerts?.length && (
        <button
          onClick={() => onAvoid({ id: segment.route_id!, label: rideLabel(segment) })}
          className="mt-1.5 flex items-center gap-1.5 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-left text-xs font-medium text-white hover:bg-zinc-700"
        >
          <Ban className="size-3.5 shrink-0" aria-hidden />
          {t("Find a way without {route}", { route: rideLabel(segment) })}
        </button>
      )}
      {between.length ? (
        <Disclosure label={ride}>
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
          {ride}
        </p>
      )}
      <div className="mt-2 flex justify-between gap-2 narrow:flex-wrap">
        <p className="text-sm text-zinc-200">
          {t("Get off at {stop}", { stop: segment.to.name })}
        </p>
        {time(segment.arrival_time)}
      </div>
    </>
  );
}

/** Walking, driving or cycling, and where to leave the car or the bike. */
function TravelDetails({ segment }: { segment: TripSegment }) {
  const { type, parking_seconds, parking_fee } = segment;
  const label =
    type === "drive"
      ? t("Driving directions")
      : type === "bike"
        ? t("Cycling directions")
        : t("Walking directions");
  return (
    <>
      <div className="flex justify-between gap-2 narrow:flex-wrap">
        <p className="text-sm font-medium text-white">{segment.instruction}</p>
        {time(segment.departure_time)}
      </div>
      {segment.duration > 0 && (
        <p className="text-xs text-zinc-400">
          {type === "walk"
            ? t("About {time}", { time: formatDuration(segment.duration) })
            : t("About {time}, {distance}", {
                time: formatDuration(segment.duration),
                distance: formatDistance(segment.distance),
              })}
        </p>
      )}
      {!!parking_seconds && (
        <p className="mt-1 text-xs text-zinc-300">
          {type === "drive"
            ? t("Then {time} to park", { time: formatDuration(parking_seconds) })
            : t("Then {time} to lock your bike", { time: formatDuration(parking_seconds) })}
          {parking_fee && ". "}
          {parking_fee === "yes" && t("Parking costs money here.")}
          {parking_fee === "some" && t("Some of the parking here is free.")}
          {parking_fee === "no" && t("Parking is free here.")}
        </p>
      )}
      {type === "drive" && !!parking_seconds && (
        <p className="text-xs text-zinc-400">{t("Lots can fill up early on weekdays")}</p>
      )}
      {!!segment.steps?.length && (
        <Disclosure label={label}>
          <StepDirections steps={segment.steps} />
        </Disclosure>
      )}
    </>
  );
}

const LEG_ICONS = { walk: Footprints, drive: Car, bike: Bike };
const LEG_COLORS = { walk: undefined, drive: "#1d4ed8", bike: "#0f766e" };

export function TripSteps({
  route,
  destination,
  currentLeg,
  onAvoid,
}: {
  route: TripRoute;
  destination: string;
  /** Set while being guided: earlier legs are dimmed, this one marked. */
  currentLeg?: number;
  onAvoid?: (route: AvoidedRoute) => void;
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
          const ride = segment.type === "transit";
          const Icon =
            segment.type !== "transit"
              ? LEG_ICONS[segment.type]
              : segment.vehicle_type === "CTrain"
                ? Train
                : Bus;
          const color = segment.type === "transit" ? segment.color : LEG_COLORS[segment.type];
          const next = segments[i + 1];
          const past = currentLeg !== undefined && i < currentLeg;
          const wait =
            next?.departure_time && segment.arrival_time
              ? next.departure_time - segment.arrival_time - (segment.parking_seconds ?? 0)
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
                  aria-label={t("Show {place} on the map", { place: segment.from.name })}
                  className={cn(
                    "flex size-9 shrink-0 items-center justify-center rounded-full text-white",
                    walk && "bg-zinc-800 text-zinc-300"
                  )}
                  style={color ? { backgroundColor: color, color: inkOn(color) } : undefined}
                >
                  <Icon className="size-4" />
                </button>
                <span
                  className={cn("my-1 w-1 flex-1 rounded", walk && "bg-zinc-700")}
                  style={{ backgroundColor: color }}
                />
              </div>
              <div className="min-w-0 flex-1 pb-4 pt-1">
                {past && <p className="text-xs font-medium text-zinc-400">{t("Done")}</p>}
                {ride ? (
                  <RideDetails segment={segment} onAvoid={onAvoid} />
                ) : (
                  <TravelDetails segment={segment} />
                )}
                {wait >= 60 && (
                  <p className="mt-2 text-xs text-zinc-400">
                    {t("Wait {time}", { time: formatDuration(wait) })}
                  </p>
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
            {t("Arrive at {place}", { place: destination })}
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
      aria-label={t("Back to routes")}
    >
      <ArrowLeft className="size-4" />
    </button>
  );
}
