"""
Train positions.

No city here publishes GPS for its trains. Each running trip is placed on its
*own* track shape: find the two stops the train is between, then travel the
matching fraction of the track between them.

Where a line's stop times are predicted (Calgary, most days) those positions
follow the real service. Otherwise all there is to go on is the timetable, and
the result says so with `realtime: False`.
"""

import time
from datetime import timedelta
from typing import Iterator, List, Optional, Tuple

import numpy as np

from services.gtfs_static import GtfsStore, Trip, get_store, service_window
from services.network import station_name
from services.realtime import TripUpdate, get_trip_updates, resolve

# Show a train waiting at its first stop only when it is about to leave.
TERMINAL_LEAD_SECONDS = 120
# Trains pause at each platform; hold them there before gliding on.
DWELL_SECONDS = 25


def _stop_name(store: GtfsStore, row: int) -> str:
    return station_name(store.stops[store.stop_ids[store.st_stop[row]]]["stop_name"])


def place_train(store: GtfsStore, update: TripUpdate, now: float) -> Optional[dict]:
    """Where a train with live predictions is, or None if it isn't on the track."""
    trip = store.trips.get(update.trip_id)
    if trip is None or update.cancelled:
        return None
    live = resolve(store, trip, update, now)
    if live is None:
        return None
    times = [live.times[r] for r in range(trip.start, trip.end)]
    return _place(store, trip, times, now, live.delay)


def _place(
    store: GtfsStore, trip: Trip, times: List[int], now: float, delay: Optional[int]
) -> Optional[dict]:
    """`delay` is None when the times are only the timetable's."""
    if now < times[0] - TERMINAL_LEAD_SECONDS or now > times[-1] + DWELL_SECONDS:
        return None
    if trip.shape_id not in store.shape_range:
        return None

    nxt = next((i for i, t in enumerate(times) if t > now), len(times) - 1)
    prev = max(nxt - 1, 0)
    d_prev = float(store.st_dist[trip.start + prev])
    d_next = float(store.st_dist[trip.start + nxt])
    span = times[nxt] - times[prev]
    if nxt == prev or span <= 0:
        progress = 0.0
    else:
        dwell = min(DWELL_SECONDS, span * 0.3)
        progress = min(1.0, max(0.0, (now - times[prev] - dwell) / (span - dwell)))

    along = d_prev + (d_next - d_prev) * progress  # km
    (lon, lat), heading = store.point_at(trip.shape_id, along)
    route = store.routes[trip.route_id]
    return {
        "vehicle_id": f"trip_{trip.trip_id}",
        "trip_id": trip.trip_id,
        "route_id": trip.route_id.split("-")[0],
        "route_short_name": route["route_short_name"],
        "vehicle_type": "CTrain",
        "line": route["line"],
        "color": route["color"],
        "headsign": trip.headsign,
        "position": {
            "latitude": lat, "longitude": lon, "bearing": heading, "speed": None,
        },
        # With /shapes/{id}, lets a client run the train along the track itself.
        "shape_id": trip.shape_id,
        "shape_distance": round(along * 1000, 1),
        "prev_stop": _stop_name(store, trip.start + prev),
        "next_stop": _stop_name(store, trip.start + nxt),
        "next_stop_time": times[nxt],
        "delay_seconds": delay or 0,
        "progress": round(progress * 100, 1),
        "interpolated": True,
        "realtime": delay is not None,
        "timestamp": int(now),
    }


def _rail_trips(store: GtfsStore) -> Tuple[List[Trip], np.ndarray, np.ndarray]:
    """Every train trip with when it starts and ends, in seconds into its day."""
    if "rail_trips" not in store.cache:
        trips = [t for r in store.rail_routes for t in store.trips_on_route(r)]
        first = np.array([store.st_dep[t.start] for t in trips], np.int64)
        last = np.array([store.st_arr[t.end - 1] for t in trips], np.int64)
        store.cache["rail_trips"] = (trips, first, last)
    return store.cache["rail_trips"]


def timetabled_trains(store: GtfsStore, now: float) -> Iterator[dict]:
    """Where the timetable says the trains are."""
    trips, first, last = _rail_trips(store)
    today = service_window(now)[-1]
    # Tomorrow as well: its first train may be waiting just before midnight.
    for day in (*service_window(now), today + timedelta(days=1)):
        base, running = store.day_start(day), store.active_services(day)
        at = now - base
        out = np.flatnonzero((first - TERMINAL_LEAD_SECONDS <= at) & (at <= last + DWELL_SECONDS))
        for i in out.tolist():
            trip = trips[i]
            if trip.service_id not in running:
                continue
            times = (store.st_dep[trip.start : trip.end].astype(np.int64) + base).tolist()
            train = _place(store, trip, times, now, None)
            if train:
                yield train


async def get_interpolated_ctrain_positions(line: Optional[str] = None) -> List[dict]:
    store = get_store()
    if store is None:
        return []
    now = time.time()
    rail = set(store.rail_routes)
    updates = (await get_trip_updates()).values()
    live = [
        train
        for u in updates
        if (t := store.trips.get(u.trip_id)) and t.route_id in rail
        and (train := place_train(store, u, now))
    ]
    predicted = {t["line"] for t in live}
    trains = live + [t for t in timetabled_trains(store, now) if t["line"] not in predicted]
    return [t for t in trains if not line or t["line"].lower() == line.lower()]
