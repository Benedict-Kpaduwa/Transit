import { CITY } from "@/lib/city";
import type { Coords, LiveTrip, TripRoute, TripSegment } from "@/services/api";
import { formatClock, formatDuration } from "@/lib/format";
import { metersBetween } from "@/lib/track-path";

/**
 * Works out what a rider should do next. No clocks, network or React in here:
 * the same inputs always give the same answer, so it can be tested.
 */

const AT_STOP_M = 60;
const LEFT_STOP_M = 150;
const SET_OFF_M = 50;
const WALK_SPEED = 1.25; // metres a second
/** Slack between reaching the stop and the bus leaving. */
const BUFFER_S = 60;
/** A vehicle is gone this long after it was due out. */
const GONE_S = 45;

/** What can't be worked out from the present moment alone. */
export interface Progress {
  leg: number;
  /** They have left the start point. */
  setOff: boolean;
  /** They are on the vehicle of the current leg. */
  aboard: boolean;
  startedFrom: Coords | null;
}

export interface Situation {
  route: TripRoute;
  /** Live status by trip id; missing means the published times stand. */
  live: Record<string, LiveTrip | undefined>;
  location: Coords | null;
  now: number;
}

export type Phase = "leave" | "walk" | "wait" | "ride" | "arrived" | "problem";

export interface Guidance {
  phase: Phase;
  headline: string;
  detail: string;
  /** How soon the rider has to act. */
  urgency: "calm" | "soon" | "now";
  leg: number;
  arriveAt: number;
  realtime: boolean;
  /** Changes when there is something new worth interrupting someone for. */
  alertKey: string | null;
}

export const startProgress = (location: Coords | null): Progress => ({
  leg: 0,
  setOff: false,
  aboard: false,
  startedFrom: location,
});

const toPoint = ([lng, lat]: [number, number]): Coords => ({ lng, lat });
const distanceTo = (location: Coords | null, stop: { coordinates: [number, number] }) =>
  location ? metersBetween(location, toPoint(stop.coordinates)) : null;

export function vehicleName(ride: TripSegment): string {
  if (ride.vehicle_type === "CTrain") return `${ride.line ?? CITY.rail} train`;
  return ride.line ? `${ride.line} bus` : `Route ${ride.route_short_name} bus`;
}

export interface RideTimes {
  boardAt: number;
  alightAt: number;
  boarded: boolean; // the vehicle has left the boarding stop
  alighted: boolean; // ...and the one they get off at
  stopsLeft: number;
  nextStop: string | null;
  cancelled: boolean;
  realtime: boolean;
}

/** When a ride really starts and ends, from the live trip when there is one. */
export function rideTimes(ride: TripSegment, live: LiveTrip | undefined, now: number): RideTimes {
  const planned = ride.stops ?? [];
  const boardAt = ride.departure_time ?? 0;
  const alightAt = ride.arrival_time ?? boardAt;
  // Loop routes visit a stop twice: take the visit closest to the plan.
  let from = -1;
  live?.stops.forEach((stop, i) => {
    if (stop.stop_id !== ride.from.stop_id) return;
    const gap = Math.abs(stop.scheduled - boardAt);
    if (from < 0 || gap < Math.abs(live.stops[from].scheduled - boardAt)) from = i;
  });
  const to = live
    ? live.stops.findIndex((stop, i) => i > from && stop.stop_id === ride.to.stop_id)
    : -1;
  if (!live || from < 0 || to < 0) {
    const ahead = planned.slice(1).filter((s) => (s.time ?? alightAt) > now);
    return {
      boardAt,
      alightAt,
      boarded: now > boardAt + GONE_S,
      alighted: now > alightAt + GONE_S,
      stopsLeft: ahead.length,
      nextStop: ahead[0]?.name ?? null,
      cancelled: !!live?.cancelled,
      realtime: false,
    };
  }
  const ahead = live.stops.slice(from + 1, to + 1).filter((s) => !s.passed);
  return {
    boardAt: live.stops[from].time,
    alightAt: live.stops[to].time,
    boarded: live.stops[from].passed,
    alighted: live.stops[to].passed,
    stopsLeft: ahead.length,
    nextStop: ahead[0]?.name ?? null,
    cancelled: live.cancelled || live.stops[from].skipped,
    realtime: live.realtime,
  };
}

const timesFor = (ride: TripSegment, s: Situation) =>
  rideTimes(ride, ride.trip_id ? s.live[ride.trip_id] : undefined, s.now);

/** Move on to the next leg when this one is finished. */
export function advance(progress: Progress, s: Situation): Progress {
  const { segments } = s.route;
  const segment = segments[progress.leg];
  if (!segment) return progress;
  const next = { ...progress, leg: progress.leg + 1, aboard: false };

  if (segment.type !== "transit") {
    const toEnd = distanceTo(s.location, segment.to);
    const onward = segments[progress.leg + 1];
    if (!progress.setOff) {
      const moved =
        s.location && progress.startedFrom
          ? metersBetween(s.location, progress.startedFrom) > SET_OFF_M
          : false;
      if (toEnd !== null && toEnd < AT_STOP_M) return { ...next, setOff: true };
      if (moved || s.now >= leaveAt(progress, s)) return { ...progress, setOff: true };
      return progress;
    }
    if (toEnd !== null) return toEnd < AT_STOP_M ? next : progress;
    // Without a location, go by the clock.
    const due = onward?.type === "transit" ? timesFor(onward, s).boardAt : segment.arrival_time;
    return s.now >= (due ?? 0) - (onward ? BUFFER_S : 0) ? next : progress;
  }

  const times = timesFor(segment, s);
  if (!progress.aboard) {
    if (!times.boarded || times.cancelled) return progress;
    const away = distanceTo(s.location, segment.from);
    // Still standing at the stop after it has left: they missed it.
    return away === null || away > LEFT_STOP_M
      ? { ...progress, aboard: true, setOff: true }
      : progress;
  }
  const toEnd = distanceTo(s.location, segment.to);
  if (toEnd === null) return times.alighted ? next : progress;
  return toEnd < AT_STOP_M && s.now > times.alightAt - 90 ? next : progress;
}

/** When they have to leave the start point to catch the first ride. */
export function leaveAt(progress: Progress, s: Situation): number {
  const [first, second] = s.route.segments;
  if (progress.leg > 0 || first.type === "transit") return 0;
  if (second?.type !== "transit") return first.departure_time ?? 0;
  return timesFor(second, s).boardAt - first.duration - BUFFER_S;
}

const minutes = (seconds: number) => Math.max(0, Math.floor(seconds / 60));
const inMinutes = (seconds: number) =>
  minutes(seconds) === 0 ? "now" : `in ${formatDuration(minutes(seconds) * 60)}`;

/** The next ride from `leg` on that can no longer be caught, if any. */
function brokenConnection(progress: Progress, s: Situation): string | null {
  const { segments } = s.route;
  const current = segments[progress.leg];
  let ready = s.now;
  let i = progress.leg;
  if (current.type === "transit" && progress.aboard) {
    ready = Math.max(s.now, timesFor(current, s).alightAt);
    i++;
  } else if (current.type === "transit") {
    const times = timesFor(current, s);
    if (times.cancelled) return `The ${vehicleName(current)} is cancelled`;
    // Give someone who has just stepped on time to move away from the stop.
    if (times.boarded && s.now > times.boardAt + 90) {
      return `The ${vehicleName(current)} has left`;
    }
    ready = times.alightAt;
    i++;
  }
  for (; i < segments.length; i++) {
    const segment = segments[i];
    if (segment.type !== "transit") {
      const left = i === progress.leg ? distanceTo(s.location, segment.to) : null;
      // Streets aren't straight lines, hence the 1.3.
      const walk = left === null ? segment.duration : (left * 1.3) / WALK_SPEED;
      const waiting = i === progress.leg && !progress.setOff ? 0 : walk;
      // With no idea where they are, assume a walk in progress is on schedule.
      if (i !== progress.leg || left !== null) ready += waiting;
      continue;
    }
    const times = timesFor(segment, s);
    if (times.cancelled) return `The ${vehicleName(segment)} is cancelled`;
    if (times.boarded || ready > times.boardAt + GONE_S) {
      return i === progress.leg + 1 && times.boarded
        ? `The ${vehicleName(segment)} has left`
        : `You'll probably miss the ${vehicleName(segment)}`;
    }
    ready = times.alightAt;
  }
  return null;
}

/** When they'll get there if everything runs as it is running now. */
function arrival(progress: Progress, s: Situation): number {
  const { segments, summary } = s.route;
  for (let i = segments.length - 1; i >= progress.leg; i--) {
    if (segments[i].type === "transit") {
      const after = segments.slice(i + 1).reduce((sum, x) => sum + x.duration, 0);
      return timesFor(segments[i], s).alightAt + after;
    }
  }
  const left = distanceTo(s.location, segments[segments.length - 1].to);
  return left === null ? summary.arrive_at : s.now + (left * 1.3) / WALK_SPEED;
}

export function describe(progress: Progress, s: Situation): Guidance {
  const { segments, summary } = s.route;
  const segment = segments[progress.leg];
  if (!segment) {
    return {
      phase: "arrived",
      headline: "You've arrived",
      detail: segments[segments.length - 1].to.name,
      urgency: "calm",
      leg: segments.length,
      arriveAt: summary.arrive_at,
      realtime: false,
      alertKey: null,
    };
  }
  const base = { leg: progress.leg, arriveAt: arrival(progress, s) };
  const problem = brokenConnection(progress, s);
  if (problem) {
    return {
      ...base,
      phase: "problem",
      headline: problem,
      detail: "Look for another way from where you are.",
      urgency: "now",
      realtime: true,
      alertKey: `problem:${problem}`,
    };
  }

  if (segment.type !== "transit") {
    const ride = segments[progress.leg + 1];
    const times = ride?.type === "transit" ? timesFor(ride, s) : null;
    const leaves =
      ride && times
        ? `${vehicleName(ride)} leaves ${inMinutes(times.boardAt - s.now)}, at ${formatClock(times.boardAt)}`
        : `Arrive at ${formatClock(base.arriveAt)}`;
    const realtime = !!times?.realtime;
    if (!progress.setOff) {
      const wait = leaveAt(progress, s) - s.now;
      if (wait >= 60) {
        const soon = wait < 6 * 60;
        return {
          ...base,
          phase: "leave",
          headline: `Leave in ${formatDuration(minutes(wait) * 60)}`,
          detail: leaves,
          urgency: soon ? "soon" : "calm",
          realtime,
          alertKey: soon ? "leave-soon" : null,
        };
      }
      return {
        ...base,
        phase: "leave",
        headline: "Leave now",
        detail: leaves,
        urgency: "now",
        realtime,
        alertKey: "leave-now",
      };
    }
    return {
      ...base,
      phase: "walk",
      headline: segment.instruction,
      detail: leaves,
      urgency: times && times.boardAt - s.now < 180 ? "soon" : "calm",
      realtime,
      // "Leave now" stands until they've had a chance to see it.
      alertKey: progress.leg === 0 ? "leave-now" : `walk:${progress.leg}`,
    };
  }

  const times = timesFor(segment, s);
  if (!progress.aboard) {
    const away = times.boardAt - s.now;
    const close = away < 150;
    return {
      ...base,
      phase: "wait",
      headline:
        minutes(away) === 0
          ? `Your ${vehicleName(segment)} is arriving`
          : `Your ${vehicleName(segment)} is ${minutes(away)} min away`,
      detail: `Board at ${segment.from.name}${segment.headsign ? `, towards ${segment.headsign}` : ""}`,
      urgency: close ? "now" : "calm",
      realtime: times.realtime,
      alertKey: close ? `board:${progress.leg}` : null,
    };
  }

  const toEnd = distanceTo(s.location, segment.to);
  const off = segment.to.name;
  if (times.alighted && toEnd !== null && toEnd > 400) {
    return {
      ...base,
      phase: "problem",
      headline: "You may have passed your stop",
      detail: `You were to get off at ${off}.`,
      urgency: "now",
      realtime: times.realtime,
      alertKey: `overshot:${progress.leg}`,
    };
  }
  const last = times.stopsLeft <= 1;
  const arriving = last && (times.alightAt - s.now < 45 || (toEnd !== null && toEnd < 200));
  return {
    ...base,
    phase: "ride",
    headline: arriving
      ? `Get off here: ${off}`
      : last
        ? "Get off at the next stop"
        : `Stay on for ${times.stopsLeft} stops`,
    detail: arriving
      ? `Arriving ${inMinutes(times.alightAt - s.now)}`
      : last
        ? `${off}, ${inMinutes(times.alightAt - s.now)}`
        : `Get off at ${off}, ${formatClock(times.alightAt)}${times.nextStop ? `. Next: ${times.nextStop}` : ""}`,
    urgency: last ? "now" : times.stopsLeft === 2 ? "soon" : "calm",
    realtime: times.realtime,
    alertKey: last ? `alight:${progress.leg}` : null,
  };
}
