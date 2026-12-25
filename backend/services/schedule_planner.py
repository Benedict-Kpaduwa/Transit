"""
Trip planning from the published schedule alone.

Used when the Transit API is unavailable or out of quota. It is a connection
scan repeated once per ride: round k finds the earliest arrival at every stop
using at most k vehicles, so the results are a genuine trade-off between
arriving sooner and changing less.
"""

import math
from datetime import datetime, timedelta
from typing import Dict, List, NamedTuple, Optional, Tuple

import numpy as np

from services.city import LOCAL_TZ
from services.gtfs_static import GtfsStore, Trip

# Straight-line metres per second: 1.3 m/s on streets that wind about 30%.
WALK_SPEED = 1.0
ACCESS_RADIUS_M = 1200
TRANSFER_RADIUS_M = 350
TRANSFER_SECONDS = 60
MAX_RIDES = 4
MAX_WALK_ONLY_M = 5000
INF = 1 << 60


class Walk(NamedTuple):
    from_stop: Optional[str]  # None = the trip's origin
    to_stop: Optional[str]  # None = the trip's destination
    meters: float
    start: int
    end: int


class Ride(NamedTuple):
    trip: Trip
    base: int  # epoch the trip's times count from
    row_on: int
    row_off: int
    start: int
    end: int


Journey = List[object]


class Avoid(NamedTuple):
    """What a trip has to do without."""

    trips: frozenset = frozenset()  # cancelled
    routes: frozenset = frozenset()  # route ids
    # Route ids, and the stops (by index) between which they don't run.
    sections: Tuple[Tuple[frozenset, np.ndarray], ...] = ()
    stops: frozenset = frozenset()  # by index: closed, but passed through


NOTHING = Avoid()


class _Window(NamedTuple):
    dep: list
    arr: list
    src: list  # -1 where the vehicle doesn't run, and nobody stays aboard
    dst: list
    key: list
    row: list
    base: list


def _distances(store: GtfsStore, lat: float, lon: float) -> np.ndarray:
    ky = 111_195
    kx = ky * math.cos(math.radians(lat))
    return np.hypot((store.stop_lat - lat) * ky, (store.stop_lon - lon) * kx)


def walkable(store: GtfsStore, lat: float, lon: float, radius: float) -> Dict[int, float]:
    d = _distances(store, lat, lon)
    return {int(i): float(d[i]) for i in np.flatnonzero(d <= radius)}


def _access(store: GtfsStore, lat: float, lon: float) -> Dict[int, float]:
    near = walkable(store, lat, lon, ACCESS_RADIUS_M)
    return near or walkable(store, lat, lon, ACCESS_RADIUS_M * 2.5)


def _footpaths(store: GtfsStore, stop: int) -> Dict[int, float]:
    paths = store.cache.setdefault("footpaths", {})
    if stop not in paths:
        paths[stop] = walkable(
            store, store.stop_lat[stop], store.stop_lon[stop], TRANSFER_RADIUS_M
        )
    return paths[stop]


def _allowed(store: GtfsStore, rows: np.ndarray, avoid: Avoid) -> np.ndarray:
    """Hops on trips that still run, at least in part."""
    keep = np.ones(len(rows), bool)
    if avoid.trips:
        gone = [i for i, t in enumerate(store.trip_list) if t.trip_id in avoid.trips]
        keep &= ~np.isin(store.st_trip[rows], gone)
    if avoid.routes:
        keep &= ~_on_routes(store, rows, avoid.routes)
    return keep


def _on_routes(store: GtfsStore, rows: np.ndarray, route_ids: frozenset) -> np.ndarray:
    trips = [store.st_trip[t.start] for r in route_ids for t in store.trips_on_route(r)]
    return np.isin(store.st_trip[rows], trips)


def _shut(store: GtfsStore, rows: np.ndarray, avoid: Avoid) -> np.ndarray:
    """Hops within a section that isn't running: everyone has to get off before it."""
    shut = np.zeros(len(rows), bool)
    for route_ids, stops in avoid.sections:
        inside = np.isin(store.st_stop[rows], stops) & np.isin(store.st_stop[rows + 1], stops)
        shut |= inside & _on_routes(store, rows, route_ids)
    return shut


def _window(store: GtfsStore, start: int, end: int, avoid: Avoid = NOTHING) -> _Window:
    """Every hop between consecutive stops departing in [start, end]."""
    if "trip_service" not in store.cache:
        ids = {s: i for i, s in enumerate({t.service_id for t in store.trip_list})}
        store.cache["service_no"] = ids
        same = np.zeros(len(store.st_trip), bool)
        same[:-1] = (store.st_trip[:-1] == store.st_trip[1:]) & (store.st_trip[:-1] >= 0)
        same[:-1] &= (store.st_stop[:-1] >= 0) & (store.st_stop[1:] >= 0)
        store.cache["has_next"] = same
        # Last, because other threads take it to mean that all of these are here.
        store.cache["trip_service"] = np.array([ids[t.service_id] for t in store.trip_list])

    first = datetime.fromtimestamp(start, LOCAL_TZ).date() - timedelta(days=1)
    parts = []
    for n in range(3):
        day = first + timedelta(days=n)
        base = store.day_start(day)
        running = [
            store.cache["service_no"][s]
            for s in store.active_services(day)
            if s in store.cache["service_no"]
        ]
        in_time = (store.st_dep >= start - base) & (store.st_dep <= end - base)
        rows = np.flatnonzero(in_time & store.cache["has_next"])
        rows = rows[np.isin(store.cache["trip_service"][store.st_trip[rows]], running)]
        if avoid != NOTHING:
            rows = rows[_allowed(store, rows, avoid)]
        parts.append((rows, np.full(len(rows), base, np.int64), store.st_trip[rows] * 3 + n))
    rows = np.concatenate([p[0] for p in parts])
    base = np.concatenate([p[1] for p in parts])
    key = np.concatenate([p[2] for p in parts])
    dep = store.st_dep[rows] + base
    # Stable: many consecutive stops share a minute and must stay in order.
    order = np.argsort(dep, kind="stable")
    rows, base = rows[order], base[order]
    return _Window(
        dep[order].tolist(),
        (store.st_arr[rows + 1] + base).tolist(),
        np.where(_shut(store, rows, avoid), -1, store.st_stop[rows]).tolist(),
        store.st_stop[rows + 1].tolist(),
        key[order].tolist(),
        rows.tolist(),
        base.tolist(),
    )


def _scan(
    store: GtfsStore,
    w: _Window,
    access: Dict[int, float],
    egress: Dict[int, float],
    depart: int,
    closed: frozenset = frozenset(),
) -> List[Journey]:
    """Best journey for each number of rides that improves on fewer rides."""
    n = len(store.stop_ids)
    best = [INF] * n
    ready = [INF] * n  # when you can board at each stop this round
    walked = [0.0] * n
    came_from: List[Dict[int, int]] = [{}]  # round -> stop -> stop alighted at
    for s, m in access.items():
        if s in closed:
            continue
        ready[s] = depart + int(m / WALK_SPEED)
        walked[s] = m
    rides: List[Dict[int, Tuple[int, int, int]]] = [{}]
    target = INF
    finals = []

    for k in range(1, MAX_RIDES + 1):
        reached: Dict[int, Tuple[int, int, int]] = {}
        boarded: Dict[int, int] = {}
        for i, dep in enumerate(w.dep):
            if dep >= target:
                break
            key, src = w.key[i], w.src[i]
            if src < 0:
                boarded.pop(key, None)
                continue
            on = boarded.get(key)
            if ready[src] <= dep and (on is None or walked[src] < walked[w.src[on]]):
                boarded[key] = on = i
            if on is None:
                continue
            arr, dst = w.arr[i], w.dst[i]
            if arr < best[dst] and arr < target and dst not in closed:
                best[dst] = arr
                reached[dst] = (arr, on, i)
        rides.append(reached)
        if not reached:
            break

        final = None
        for s, (arr, _, _) in reached.items():
            if s in egress and arr + int(egress[s] / WALK_SPEED) < target:
                target = arr + int(egress[s] / WALK_SPEED)
                final = s
        if final is not None:
            finals.append((k, final))

        ready, walked, origin = [INF] * n, [0.0] * n, {}
        for s, (arr, _, _) in reached.items():
            for t, m in _footpaths(store, s).items():
                if t in closed:
                    continue
                when = arr + TRANSFER_SECONDS + int(m / WALK_SPEED)
                if when < ready[t]:
                    ready[t], walked[t], origin[t] = when, m, s
        came_from.append(origin)

    return [
        _trace(store, w, rides, came_from, access, egress, k, stop) for k, stop in finals
    ]


def _trace(store, w, rides, came_from, access, egress, k, stop) -> Journey:
    ids, legs = store.stop_ids, []
    arrive = rides[k][stop][0]
    if egress[stop] > 0:
        end = arrive + int(egress[stop] / WALK_SPEED)
        legs.append(Walk(ids[stop], None, egress[stop], arrive, end))
    while k:
        arr, on, off = rides[k][stop]
        trip = store.trip_list[store.st_trip[w.row[on]]]
        legs.append(Ride(trip, w.base[on], w.row[on], w.row[off] + 1, w.dep[on], arr))
        board = w.src[on]
        k -= 1
        if k == 0:
            # Leave just in time for the first vehicle, not straight away.
            m = access[board]
            legs.append(Walk(None, ids[board], m, w.dep[on] - int(m / WALK_SPEED), w.dep[on]))
            break
        stop = came_from[k][board]
        if stop != board:
            m = _footpaths(store, stop)[board]
            at = rides[k][stop][0]
            legs.append(Walk(ids[stop], ids[board], m, at, at + int(m / WALK_SPEED)))
    legs.reverse()
    return legs


def plan(
    store: GtfsStore,
    origin: Tuple[float, float],
    destination: Tuple[float, float],
    depart: Optional[int] = None,
    arrive_by: Optional[int] = None,
    limit: int = 3,
    avoid: Avoid = NOTHING,
) -> List[Journey]:
    """Journeys between two (lng, lat) points, soonest arrival first."""
    olat, olon, dlat, dlon = origin[1], origin[0], destination[1], destination[0]
    access, egress = _access(store, olat, olon), _access(store, dlat, dlon)
    kx = math.cos(math.radians(olat))
    direct = 111_195 * math.hypot(dlat - olat, (dlon - olon) * kx)

    journeys: List[Journey] = []
    if access and egress:
        if arrive_by:
            journeys = _latest(store, access, egress, arrive_by, avoid)
        else:
            for hours in (3, 10):  # the long window reaches the first morning trips
                w = _window(store, depart, depart + hours * 3600, avoid)
                journeys = _scan(store, w, access, egress, depart, avoid.stops)
                if journeys:
                    # Also offer the next one after the fastest option leaves.
                    fastest = min(journeys, key=lambda j: j[-1].end)
                    ride = next(leg for leg in fastest if isinstance(leg, Ride))
                    walk = fastest[0].end - fastest[0].start
                    journeys += _scan(
                        store, w, access, egress, ride.start - walk + 60, avoid.stops
                    )
                    break

    walk_seconds = int(direct / WALK_SPEED)
    start = (arrive_by - walk_seconds) if arrive_by else depart
    on_foot = [Walk(None, None, direct, start, start + walk_seconds)]
    if direct <= MAX_WALK_ONLY_M:
        # Riding is pointless if walking the whole way is as quick.
        journeys = [j for j in journeys if j[-1].end - (depart or j[0].start) < walk_seconds]
        if not journeys or direct < 1200:
            journeys.append(on_foot)

    unique, seen = [], set()
    order = (lambda j: -j[0].start) if arrive_by else (lambda j: j[-1].end)
    for j in sorted(journeys, key=order):
        key = tuple(leg.trip.trip_id for leg in j if isinstance(leg, Ride))
        if key not in seen:
            seen.add(key)
            unique.append(j)
    return unique[:limit]


def _latest(
    store: GtfsStore, access, egress, arrive_by: int, avoid: Avoid = NOTHING,
    window: Optional[_Window] = None,
) -> List[Journey]:
    """Leave as late as possible and still arrive on time (bisection)."""
    earliest = arrive_by - 4 * 3600
    w = window or _window(store, earliest, arrive_by, avoid)
    lo, hi, found = earliest, arrive_by, []
    while hi - lo > 60:
        mid = (lo + hi) // 2
        scan = _scan(store, w, access, egress, mid, avoid.stops)
        on_time = [j for j in scan if j[-1].end <= arrive_by]
        if on_time:
            lo, found = mid, on_time
        else:
            hi = mid
    return found


def plan_from(
    store: GtfsStore,
    starts: List[Dict[int, float]],
    destination: Tuple[float, float],
    depart: Optional[int] = None,
    arrive_by: Optional[int] = None,
    avoid: Avoid = NOTHING,
) -> List[Optional[Journey]]:
    """
    The best journey from each of several places, given as the seconds it
    takes to be standing at each stop there. For arriving by car or bicycle.
    """
    egress = _access(store, destination[1], destination[0])
    if not egress or not starts:
        return [None] * len(starts)
    if arrive_by:
        w = _window(store, arrive_by - 4 * 3600, arrive_by, avoid)
    else:
        w = _window(store, depart, depart + 3 * 3600, avoid)
    best = []
    for access in starts:
        if arrive_by:
            found = _latest(store, access, egress, arrive_by, avoid, w)
            best.append(max(found, key=lambda j: j[0].start, default=None))
        else:
            found = _scan(store, w, access, egress, depart, avoid.stops)
            # Each has one ride more than the last; a few minutes aren't worth a change.
            best.append(
                min(
                    found,
                    key=lambda j: j[-1].end + 300 * sum(isinstance(leg, Ride) for leg in j),
                    default=None,
                )
            )
    return best
