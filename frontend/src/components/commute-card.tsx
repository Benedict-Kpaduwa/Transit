import Loading from "@/components/shared/loading";
import { usePanelFocus } from "@/hooks/usePanelFocus";
import RouteBadge from "@/components/shared/route-badge";
import { useState } from "react";
import {
  AlertTriangle,
  BellRing,
  Bell,
  Briefcase,
  ChevronRight,
  Footprints,
  Home,
  Loader2,
  Pencil,
} from "lucide-react";
import PlaceEditor from "@/components/place-editor";
import { useCommuteOptions } from "@/hooks/queries";
import { useCommute } from "@/hooks/useCommute";
import { fromCityTime, toCityTime } from "@/lib/city";
import { commuteTrip, placesKey } from "@/lib/commute";
import { formatClock, formatDelay, formatDuration } from "@/lib/format";
import { disablePush, enablePush, needsHomeScreen, type PushResult } from "@/lib/push";
import { cn } from "@/lib/utils";
import { useMapStore } from "@/stores/useMapStore";
import { useSavedStore } from "@/stores/useSavedStore";
import type { CommuteOption, CommuteRide, Direction } from "@/services/api";
import { locale, t } from "@/lib/i18n";

const QUIET = "text-zinc-600 dark:text-zinc-400";
/** Monday first. The names come from the browser, in whichever language. */
const DAYS = Array.from({ length: 7 }, (_, i) =>
  new Date(Date.UTC(2024, 0, i + 1, 12)).toLocaleDateString(locale, { weekday: "long", timeZone: "UTC" })
);
const LEADS = [5, 10, 15, 30];

function Badges({ rides }: { rides: CommuteRide[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      {rides.map((r, i) => (
        <RouteBadge key={i} color={r.color}>
          {r.line ?? r.route_short_name}
        </RouteBadge>
      ))}
    </span>
  );
}

/* ---- Setting it up --------------------------------------------------- */

function Options({
  title,
  options,
  loading,
  failed,
  chosen,
  onChoose,
}: {
  title: string;
  options: CommuteOption[] | undefined;
  loading: boolean;
  failed: boolean;
  chosen: number;
  onChoose: (index: number) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs font-medium">{title}</legend>
      {loading && <Loading label={t("Working out your trip")} />}
      {failed && <p role="alert" className="py-1.5 text-xs text-red-700 dark:text-red-400">{t("Couldn't work this out. Try again shortly.")}</p>}
      {options?.length === 0 && (
        <p className={cn("text-xs", QUIET)}>{t("No useful bus or train. Walking may be quicker.")}</p>
      )}
      {options?.map(({ way, journey }, i) => (
        <label
          key={JSON.stringify(way.rides)}
          className={cn(
            "mb-1 flex cursor-pointer items-center gap-2 rounded-lg border px-2 py-1.5 text-xs",
            i === chosen ? "border-blue-500 bg-blue-500/10" : "border-zinc-500/30"
          )}
        >
          <input type="radio" checked={i === chosen} onChange={() => onChoose(i)} className="accent-blue-500" />
          <span className="min-w-0 flex-1">
            <Badges rides={journey.rides} />
            <span className={cn("mt-0.5 block truncate", QUIET)}>{t("from {stop}", { stop: journey.rides[0].from })}</span>
          </span>
          <span className="shrink-0 text-right tabular-nums">
            {formatClock(journey.leave_at)}
            <span className={cn("block", QUIET)}>
              {formatDuration(journey.arrive_at - journey.leave_at)}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function Setup({ onDone }: { onDone: () => void }) {
  const { home, work, commute, setCommute } = useSavedStore();
  const [editing, setEditing] = useState<"home" | "work" | null>(null);
  const [days, setDays] = useState(commute?.days ?? [0, 1, 2, 3, 4]);
  const [workBy, setWorkBy] = useState(commute?.workBy ?? "09:00");
  const [homeAt, setHomeAt] = useState(commute?.homeAt ?? "17:00");
  const [chosen, setChosen] = useState({ work: 0, home: 0 });

  const panel = usePanelFocus<HTMLDivElement>("setup", onDone, '[data-opens="commute"]');

  const ready = home && work && days.length > 0 && !editing;
  const ask = (direction: Direction, time: string) =>
    ready && time
      ? {
          direction,
          origin: (direction === "work" ? home : work).coordinates,
          destination: (direction === "work" ? work : home).coordinates,
          days,
          time,
        }
      : null;
  const there = useCommuteOptions(ask("work", workBy));
  const back = useCommuteOptions(ask("home", homeAt));
  const choose = (direction: Direction) => (index: number) =>
    setChosen((c) => ({ ...c, [direction]: index }));
  // Answers to another question mean the choice no longer points at anything.
  const reset = () => setChosen({ work: 0, home: 0 });

  return (
    <div
      {...panel}
      role="group"
      aria-label={t("My commute settings")}
      className="space-y-3 p-2 outline-none"
    >
      {(["home", "work"] as const).map((slot) => {
        const place = slot === "home" ? home : work;
        const Icon = slot === "home" ? Home : Briefcase;
        if (editing === slot) {
          return <PlaceEditor key={slot} slot={slot} onDone={() => setEditing(null)} />;
        }
        return (
          <button
            key={slot}
            type="button"
            data-opens={`place-${slot}`}
            onClick={() => {
              reset();
              setEditing(slot);
            }}
            className="flex w-full items-center gap-2 rounded-lg bg-zinc-500/10 px-3 py-2 text-left text-sm hover:bg-zinc-500/20"
          >
            <Icon className="size-4 shrink-0 text-blue-500" />
            <span className="min-w-0 flex-1 break-words">
              {place?.name ?? (slot === "home" ? t("Where is home?") : t("Where is work?"))}
            </span>
            <Pencil className={cn("size-3", QUIET)} />
            <span className="sr-only">{slot === "home" ? t("Change home") : t("Change work")}</span>
          </button>
        );
      })}
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!home || !work || !there.data || !back.data) return;
        setCommute({
          days,
          workBy,
          homeAt,
          places: placesKey(home, work),
          work: there.data[chosen.work]?.way ?? null,
          home: back.data[chosen.home]?.way ?? null,
        });
        onDone();
      }}
    >
      <div className="flex flex-wrap justify-between gap-1 narrow:justify-start" role="group" aria-label={t("Days")}>
        {DAYS.map((name, day) => (
          <button
            key={name}
            type="button"
            aria-label={name}
            aria-pressed={days.includes(day)}
            onClick={() => {
              reset();
              setDays((d) => (d.includes(day) ? d.filter((x) => x !== day) : [...d, day].sort()));
            }}
            className={cn(
              "size-9 shrink-0 rounded-full text-xs font-semibold",
              days.includes(day) ? "bg-blue-600 text-white" : "bg-zinc-500/15"
            )}
          >
            {name[0].toUpperCase()}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs narrow:grid-cols-1">
        {(
          [
            [t("Be at work by"), workBy, setWorkBy],
            [t("Leave work at"), homeAt, setHomeAt],
          ] as const
        ).map(([label, value, set]) => (
          <label key={label}>
            <span className={cn("mb-1 block", QUIET)}>{label}</span>
            <input
              type="time"
              required
              value={value}
              onChange={(e) => {
                reset();
                set(e.target.value.slice(0, 5));
              }}
              className="w-full rounded-lg bg-zinc-500/10 px-2 py-1.5 text-sm dark:[color-scheme:dark]"
            />
          </label>
        ))}
      </div>

      {ready && (
        <>
          <Options
            title={t("To work")}
            options={there.data}
            loading={there.isLoading}
            failed={there.isError}
            chosen={chosen.work}
            onChoose={choose("work")}
          />
          <Options
            title={t("Back home")}
            options={back.data}
            loading={back.isLoading}
            failed={back.isError}
            chosen={chosen.home}
            onChoose={choose("home")}
          />
        </>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={!ready || !(there.data?.length || back.data?.length) || there.isLoading || back.isLoading}
          className="flex-1 rounded-lg bg-blue-600 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:bg-zinc-500/20 disabled:text-inherit"
        >
          {t("Save commute")}
        </button>
        <button type="button" onClick={onDone} className="rounded-lg px-3 text-sm hover:bg-zinc-500/15">
          {t("Cancel")}
        </button>
      </div>
      {commute && (
        <button
          type="button"
          onClick={() => {
            setCommute(null);
            onDone();
          }}
          className="py-1.5 text-xs text-red-700 dark:text-red-400"
        >
          {t("Remove my commute")}
        </button>
      )}
    </form>
    </div>
  );
}

/* ---- Notifications ---------------------------------------------------- */

const PROBLEM: Record<Exclude<PushResult, "on">, string> = {
  blocked: t("Notifications are blocked. Allow them for this site in your browser's settings."),
  unsupported: t("This browser can't receive notifications."),
  failed: t("Couldn't turn notifications on. Try again in a moment."),
};

function Notifications() {
  const { push, setPush } = useSavedStore();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const toggle = async () => {
    setBusy(true);
    setProblem("");
    try {
      if (push.on) await disablePush();
      else {
        const result = await enablePush();
        if (result !== "on") {
          setProblem(
            needsHomeScreen()
              ? t("On iPhone, first add this app to your Home Screen from the Share menu, then open it there.")
              : PROBLEM[result]
          );
        }
      }
    } catch {
      setProblem(t("Couldn't turn them off. Check your connection and try again."));
    }
    setBusy(false);
  };
  const Icon = push.on ? BellRing : Bell;
  return (
    <div className="border-t border-zinc-500/20 px-2 pt-2">
      <div className="flex items-center gap-2 text-xs">
        <button
          type="button"
          role="switch"
          aria-checked={push.on}
          disabled={busy}
          onClick={toggle}
          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
        >
          {busy ? (
            <Loader2 className="size-4 shrink-0 animate-spin" />
          ) : (
            <Icon className={cn("size-4 shrink-0", push.on ? "text-amber-600 dark:text-amber-400" : QUIET)} />
          )}
          {push.on ? t("Telling you when to leave") : t("Tell me when to leave")}
        </button>
        {push.on && (
          <select
            aria-label={t("How long before")}
            value={push.leadMinutes}
            onChange={(e) => setPush({ leadMinutes: Number(e.target.value) })}
            className="rounded-md bg-zinc-500/15 px-1.5 py-1 dark:[color-scheme:dark]"
          >
            {LEADS.map((m) => (
              <option key={m} value={m}>
                {t("{n} min before", { n: m })}
              </option>
            ))}
          </select>
        )}
      </div>
      {problem && (
        <p role="alert" className="pb-1 text-xs text-red-700 dark:text-red-400">
          {problem}
        </p>
      )}
      <p className={cn("pb-1 text-xs", QUIET)}>
        {push.on
          ? t("The server keeps your stops, times and watched routes for this, not your addresses. Turning it off deletes them.")
          : t("Works with the app closed, and warns you of delays and cancellations.")}
      </p>
    </div>
  );
}

/* ---- The card ---------------------------------------------------------- */

/** "", "tomorrow" or "Monday", for a time that may not be today. */
function dayOf(unix: number): string {
  const today = toCityTime(new Date()).slice(0, 10);
  const day = toCityTime(new Date(unix * 1000)).slice(0, 10);
  if (day === today) return "";
  const noon = (d: string) => fromCityTime(`${d}T12:00`).getTime();
  const ahead = Math.round((noon(day) - noon(today)) / 86_400_000);
  return ahead === 1 ? t("tomorrow") : DAYS[(new Date(`${day}T12:00Z`).getUTCDay() + 6) % 7];
}

/** When to leave for work or home, and on what. */
export default function CommuteCard() {
  const [editing, setEditing] = useState(false);
  const openTrip = useMapStore((s) => s.openTrip);
  const { commute, plan, next } = useCommute();

  if (editing) return <Setup onDone={() => setEditing(false)} />;
  if (!commute) {
    return (
      <button
        type="button"
        data-opens="commute"
        onClick={() => setEditing(true)}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-zinc-500/10"
      >
        <Briefcase className="size-4 shrink-0 text-blue-500" />
        <span className="min-w-0 flex-1 text-sm font-medium">
          {t("Set up my commute")}
          <span className={cn("block text-xs font-normal", QUIET)}>
            {t("See when to leave for work and home, and get told in time")}
          </span>
        </span>
        <ChevronRight className={cn("size-4", QUIET)} />
      </button>
    );
  }

  const { direction, target, journey, cancelled, alerts } = next.data ?? {};
  const open = () => {
    const trip = direction && commuteTrip(direction, target);
    if (trip) openTrip(trip);
  };
  const first = journey?.rides[0];
  const wait = journey ? journey.leave_at - next.dataUpdatedAt / 1000 : 0;
  const day = journey ? dayOf(journey.leave_at) : "";

  return (
    <div className="space-y-2 p-1">
      <div className="flex items-start">
        <button type="button" onClick={open} className="min-w-0 flex-1 rounded-xl p-2 text-left hover:bg-zinc-500/10">
          <span className={cn("block text-xs", QUIET)}>
            {direction === "home" ? t("Home") : t("To work")}
            {day && `, ${day}`}
          </span>
          {journey && first ? (
            <>
              <span className="block text-lg font-bold leading-tight">
                {wait < 60 ? t("Leave now") : t("Leave by {time}", { time: formatClock(journey.leave_at) })}
              </span>
              <span className="mt-1.5 flex items-center gap-2 text-xs">
                <Footprints className={cn("size-3.5 shrink-0", QUIET)} />
                <Badges rides={journey.rides} />
              </span>
              <span className="mt-1 block text-xs">
                {t("{time} from {stop}", { time: formatClock(first.departs), stop: first.from })}
                {first.realtime && (
                  <span
                    className={
                      first.departs - first.scheduled >= 90
                        ? "text-amber-700 dark:text-amber-400"
                        : "text-green-700 dark:text-green-400"
                    }
                  >
                    {" "}
                    · {formatDelay(first.departs - first.scheduled)}
                  </span>
                )}
              </span>
              <span className={cn("block text-xs", journey.late ? "text-red-700 dark:text-red-400" : QUIET)}>
                {journey.late
                  ? t("Arrive {time}, later than you wanted", { time: formatClock(journey.arrive_at) })
                  : t("Arrive {time}", { time: formatClock(journey.arrive_at) })}
              </span>
            </>
          ) : (
            <span className="block py-1 text-sm">
              {!plan
                ? t("No useful bus or train for these places")
                : next.isError
                  ? t("Couldn't check your commute. Trying again.")
                  : next.isLoading || next.data?.outdated
                    ? t("Checking…")
                    : t("Nothing is running for this trip")}
            </span>
          )}
        </button>
        <button
          type="button"
          data-opens="commute"
          onClick={() => setEditing(true)}
          className={cn("p-2.5", QUIET)}
          aria-label={t("Change my commute")}
        >
          <Pencil className="size-3.5" />
        </button>
      </div>

      {cancelled && (
        <p className="flex gap-1.5 px-2 text-xs text-red-700 dark:text-red-400">
          <AlertTriangle className="size-3.5 shrink-0" />
          {t("The {time} {name} is cancelled", { time: formatClock(cancelled.scheduled), name: cancelled.name })}
        </p>
      )}
      {alerts?.map((a) => (
        <details key={a.id} className="px-2 text-xs">
          <summary className="cursor-pointer text-amber-700 dark:text-amber-400">
            {a.routes[0]}: {a.title}
          </summary>
          <p className={cn("mt-1 whitespace-pre-line", QUIET)}>{a.description}</p>
        </details>
      ))}
      <Notifications />
    </div>
  );
}
