"""
A rider's regular trip to work and back.

A commute is kept as the stops it uses and the walks between them, never as
addresses: the server that watches it has no need to know where anyone lives.
Any vehicle that runs between two of its stops will do, whatever its route.
"""

from collections import Counter
from datetime import date, datetime, timedelta
from typing import Dict, List, Literal, NamedTuple, Optional, Tuple

from pydantic import BaseModel, Field, field_validator, model_validator

from services import network, schedule_planner
from services.arrivals_service import MAX_DELAY_SECONDS
from services.city import LOCAL_TZ
from services.gtfs_static import GtfsStore, Trip
from services.language import capital, tr
from services.realtime import TripUpdate, resolve

# To get from one vehicle to the next, even at the same stop.
CHANGE_SECONDS = 60
# How far before arriving, or after leaving, to look for vehicles.
SEARCH_SECONDS = 4 * 3600
# Late for work is still going to work, for a while.
WORK_LASTS, HOME_LASTS = 3600, 3 * 3600

Direction = Literal["work", "home"]


class Ride(BaseModel):
    from_stop: str = Field(max_length=64)
    to_stop: str = Field(max_length=64)


class Way(BaseModel):
    """Walk, ride, walk, ride, walk. `time` is on the city's clock."""

    time: str = Field(pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    rides: List[Ride] = Field(min_length=1, max_length=schedule_planner.MAX_RIDES)
    walks: List[int]  # seconds: one before each ride, and one after the last

    @field_validator("walks")
    @classmethod
    def _sensible(cls, walks: List[int]) -> List[int]:
        if any(not 0 <= w <= 2 * 3600 for w in walks):
            raise ValueError("walks must be between 0 seconds and 2 hours")
        return walks

    @model_validator(mode="after")
    def _one_walk_more(self) -> "Way":
        if len(self.walks) != len(self.rides) + 1:
            raise ValueError("there must be one more walk than rides")
        return self


class Commute(BaseModel):
    days: List[int] = Field(min_length=1, max_length=7)  # 0 is Monday
    work: Optional[Way] = None  # `time` is when to be there
    home: Optional[Way] = None  # `time` is when to set off

    @field_validator("days")
    @classmethod
    def _weekdays(cls, days: List[int]) -> List[int]:
        if any(not 0 <= d <= 6 for d in days):
            raise ValueError("days are numbered 0 (Monday) to 6")
        return days


class Hop(NamedTuple):
    trip: Trip
    row_on: int
    departs: int
    arrives: int
    planned: int
    realtime: bool


class Next(NamedTuple):
    direction: Direction
    day: date
    target: int  # when to be there, or to set off
    way: Way


def _at(day: date, clock: str) -> int:
    hour, minute = map(int, clock.split(":"))
    return int(datetime(day.year, day.month, day.day, hour, minute, tzinfo=LOCAL_TZ).timestamp())


def next_target(days: List[int], clock: str, now: float, lasts: int = 0) -> Tuple[date, int]:
    """The first of these weekdays when this time isn't over yet."""
    today = datetime.fromtimestamp(now, LOCAL_TZ).date()
    for offset in range(8):
        day = today + timedelta(days=offset)
        if day.weekday() in days and _at(day, clock) + lasts > now:
            return day, _at(day, clock)
    raise ValueError("no days given")


def upcoming(commute: Commute, now: float) -> Optional[Next]:
    """The trip the rider makes next, or is making now."""
    found = [
        Next(direction, *next_target(commute.days, way.time, now, lasts), way)
        for direction, way, lasts in (
            ("work", commute.work, WORK_LASTS),
            ("home", commute.home, HOME_LASTS),
        )
        if way
    ]
    return min(found, key=lambda n: n.target, default=None)


def missing_stops(store: GtfsStore, way: Way) -> bool:
    """Stops get renumbered. The app then works the commute out afresh."""
    return any(s not in store.stops for ride in way.rides for s in (ride.from_stop, ride.to_stop))


def vehicles_between(
    store: GtfsStore, updates: Dict[str, TripUpdate], ride: Ride, start: float, end: float, now: float
) -> List[Hop]:
    """Every vehicle between two stops leaving in [start, end], cancelled ones aside."""
    rows = store.rows_for_stop(ride.from_stop)
    goal = store.stop_index.get(ride.to_stop)
    if not len(rows) or goal is None:
        return []
    found = []
    day = datetime.fromtimestamp(start, LOCAL_TZ).date() - timedelta(days=1)
    last = datetime.fromtimestamp(end, LOCAL_TZ).date()
    while day <= last:
        base, running = store.day_start(day), store.active_services(day)
        when = base + store.st_dep[rows]
        for row in rows[(when >= start - MAX_DELAY_SECONDS) & (when <= end)].tolist():
            trip = store.trip_list[store.st_trip[row]]
            if trip.service_id not in running:
                continue
            off = next((r for r in range(row + 1, trip.end) if store.st_stop[r] == goal), None)
            if off is None:
                continue
            planned = base + int(store.st_dep[row])
            departs, arrives = planned, base + int(store.st_arr[off])
            update = updates.get(trip.trip_id)
            live = None
            if update:
                near = abs(planned - now) < 12 * 3600  # an update is about today's run
                if update.cancelled and near:
                    continue
                live = None if update.cancelled else resolve(store, trip, update, now)
                if live and live.day != day:
                    live = None
            if live:
                if row < live.first_row or row in live.skipped or off in live.skipped:
                    continue
                departs, arrives = live.times[row], live.times[off]
            if start <= departs <= end:
                found.append(Hop(trip, row, departs, arrives, planned, live is not None))
        day += timedelta(days=1)
    return found


def _backwards(store, updates, way: Way, arrive_by: int, now: float) -> Optional[List[Hop]]:
    """Leave as late as possible and still be on time."""
    hops: List[Hop] = []
    deadline = arrive_by - way.walks[-1]
    for i in reversed(range(len(way.rides))):
        start = max(now, arrive_by - SEARCH_SECONDS)
        in_time = [
            h for h in vehicles_between(store, updates, way.rides[i], start, deadline, now)
            if h.arrives <= deadline
        ]
        if not in_time:
            return None
        best = max(in_time, key=lambda h: (h.departs, -h.arrives))
        hops.insert(0, best)
        deadline = best.departs - max(way.walks[i], CHANGE_SECONDS)
    return hops


def _forwards(store, updates, way: Way, ready: float, now: float) -> Optional[List[Hop]]:
    """Arrive as soon as possible."""
    hops: List[Hop] = []
    for i, ride in enumerate(way.rides):
        found = vehicles_between(store, updates, ride, ready, ready + SEARCH_SECONDS, now)
        if not found:
            return None
        best = min(found, key=lambda h: (h.arrives, -h.departs))
        hops.append(best)
        ready = best.arrives + max(way.walks[i + 1], CHANGE_SECONDS)
    return hops


def _hops_for(
    store: GtfsStore, updates: Dict[str, TripUpdate], direction: Direction, way: Way,
    target: int, now: float,
) -> Optional[List[Hop]]:
    # Someone already on their way may be closer to the stop than the start is.
    from_now = now + way.walks[0] / 2
    if direction == "work":
        return _backwards(store, updates, way, target, now) or _forwards(
            store, updates, way, from_now, now
        )
    ready = target + way.walks[0] if now < target else from_now
    return _forwards(store, updates, way, ready, now)


def journey(
    store: GtfsStore, updates: Dict[str, TripUpdate], direction: Direction, way: Way,
    target: int, now: float,
) -> Optional[dict]:
    """When to leave and what to catch, as things stand."""
    hops = _hops_for(store, updates, direction, way, target, now)
    if not hops:
        return None
    arrive_at = hops[-1].arrives + way.walks[-1]
    return {
        "leave_at": hops[0].departs - way.walks[0],
        "arrive_at": arrive_at,
        "late": direction == "work" and arrive_at > target,
        "rides": [_ride_json(store, ride, hop) for ride, hop in zip(way.rides, hops)],
    }


def _ride_json(store: GtfsStore, ride: Ride, hop: Hop) -> dict:
    route = store.routes[hop.trip.route_id]
    train = route["vehicle_type"] == "CTrain"

    def called(stop_id: str) -> str:
        name = store.stops[stop_id]["stop_name"]
        return network.station_name(name) if train else name

    return {
        "trip_id": hop.trip.trip_id,
        "row": hop.row_on,
        "name": route["line_label"] or f"Route {route['route_short_name']}",
        "route_short_name": route["route_short_name"],
        "line": route["line"],
        "vehicle_type": route["vehicle_type"],
        "color": route["color"],
        "headsign": hop.trip.headsign,
        "stops": [ride.from_stop, ride.to_stop],
        "from": called(ride.from_stop),
        "to": called(ride.to_stop),
        "departs": hop.departs,
        "arrives": hop.arrives,
        "scheduled": hop.planned,
        "realtime": hop.realtime,
    }


def ride_name(english: str) -> str:
    """ "Red Line" or "Route 9", as `_ride_json` has it, in the reader's language."""
    if english.startswith("Route "):
        return tr("Route {route}", route=english.removeprefix("Route "))
    return capital(tr(english))


def _worded(plan: Optional[dict]) -> Optional[dict]:
    """A journey to show, rather than to remember."""
    return plan and {**plan, "rides": [{**r, "name": ride_name(r["name"])} for r in plan["rides"]]}


def cancelled_ride(
    store: GtfsStore, updates: Dict[str, TripUpdate], direction: Direction, way: Way,
    target: int, now: float,
) -> Optional[dict]:
    """The ride they would have caught, if it has been cancelled."""
    if not any(u.cancelled for u in updates.values()):
        return None
    usual = _hops_for(store, {}, direction, way, target, now) or []
    for ride, hop in zip(way.rides, usual):
        update = updates.get(hop.trip.trip_id)
        if update and update.cancelled and abs(hop.planned - now) < 12 * 3600:
            return _ride_json(store, ride, hop)
    return None


def affecting(alerts: Optional[List[dict]], plan: Optional[dict]) -> List[dict]:
    """Alerts about the routes taken, unless they are only about other stops."""
    return [
        a for a in alerts or []
        if any(
            r["route_short_name"] in a["routes"]
            and (not a["stops"] or set(r["stops"]) & set(a["stops"]))
            for r in (plan["rides"] if plan else [])
        )
    ]


def status(
    store: GtfsStore, updates: Dict[str, TripUpdate], alerts: Optional[List[dict]],
    commute: Commute, now: float,
) -> dict:
    """What the app shows for the next trip."""
    coming = upcoming(commute, now)
    if coming is None:
        return {"direction": None, "outdated": False, "journey": None}
    outdated = missing_stops(store, coming.way)
    known = (store, updates, coming.direction, coming.way, coming.target, now)
    plan = None if outdated else journey(*known)
    gone = None if outdated else cancelled_ride(*known)
    return {
        "direction": coming.direction,
        "target": coming.target,
        "outdated": outdated,
        "journey": _worded(plan),
        "cancelled": gone and {**gone, "name": ride_name(gone["name"])},
        "alerts": [
            {k: a[k] for k in ("id", "title", "description", "routes")}
            for a in affecting(alerts, plan)
        ],
    }


# ----------------------------------------------------------------------
# Working out which way to go
# ----------------------------------------------------------------------


def _as_way(store: GtfsStore, legs: list, clock: str) -> Optional[Way]:
    def stop(row: int) -> str:
        return store.stop_ids[store.st_stop[row]]

    rides, walks, walked = [], [], 0
    for leg in legs:
        if isinstance(leg, schedule_planner.Walk):
            walked += leg.end - leg.start
        else:
            rides.append(Ride(from_stop=stop(leg.row_on), to_stop=stop(leg.row_off)))
            walks.append(walked)
            walked = 0
    if not rides:
        return None
    return Way(time=clock, rides=rides, walks=[*walks, walked])


def _ordinary_day(store: GtfsStore, days: List[int], now: float) -> date:
    """The coming day with the most service, so a holiday doesn't settle the way to work."""
    today = datetime.fromtimestamp(now, LOCAL_TZ).date()
    week = [today + timedelta(days=n) for n in range(1, 8)]
    trips = Counter(t.service_id for t in store.trip_list)
    return max(
        (d for d in week if d.weekday() in days),
        key=lambda d: sum(trips[s] for s in store.active_services(d)),
    )


def options(
    store: GtfsStore, direction: Direction, origin: Tuple[float, float],
    destination: Tuple[float, float], days: List[int], clock: str, now: float,
) -> List[dict]:
    """Ways to make the trip, best first."""
    target = _at(_ordinary_day(store, days, now), clock)
    if direction == "work":
        found = schedule_planner.plan(store, origin, destination, arrive_by=target)
    else:
        found = schedule_planner.plan(store, origin, destination, depart=target)
    result, seen = [], set()
    for legs in found:
        way = _as_way(store, legs, clock)
        pattern = tuple((r.from_stop, r.to_stop) for r in way.rides) if way else None
        if way is None or pattern in seen:
            continue
        seen.add(pattern)
        plan = journey(store, {}, direction, way, target, min(now, target))
        if plan:
            result.append({"way": way.model_dump(), "journey": _worded(plan)})
    # Fewer changes are worth some time, but not any amount.
    longest = 1.5 * min((_length(o) for o in result), default=0) + 10 * 60
    return [o for o in result if _length(o) <= longest]


def _length(option: dict) -> int:
    return option["journey"]["arrive_at"] - option["journey"]["leave_at"]
