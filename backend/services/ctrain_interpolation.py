"""
CTrain positions.

Calgary Transit publishes no GPS for CTrains, only predicted stop times. Each
running trip is placed on its *own* track shape: find the two stops the train
is between, then travel the matching fraction of the track between them.

The realtime feed drops stops once they are passed, so the previous stop's
time comes from the schedule plus the trip's current delay.
"""

import time
from typing import List, Optional

from services.gtfs_static import GtfsStore, get_store
from services.realtime import TripUpdate, get_trip_updates, resolve

# Show a train waiting at its first stop only when it is about to leave.
TERMINAL_LEAD_SECONDS = 120
# Trains pause at each platform; hold them there before gliding on.
DWELL_SECONDS = 25


def _stop_name(store: GtfsStore, row: int) -> str:
    return store.stops[store.stop_ids[store.st_stop[row]]]["stop_name"]


def place_train(
    store: GtfsStore, update: TripUpdate, now: float
) -> Optional[dict]:
    """Where one trip is at `now`, or None if it isn't on the track."""
    trip = store.trips.get(update.trip_id)
    if trip is None or update.cancelled:
        return None
    live = resolve(store, trip, update, now)
    if live is None:
        return None

    times = [live.times[r] for r in range(trip.start, trip.end)]
    if now < times[0] - TERMINAL_LEAD_SECONDS or now > times[-1] + DWELL_SECONDS:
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
        "delay_seconds": live.delay,
        "progress": round(progress * 100, 1),
        "interpolated": True,
        "timestamp": int(now),
    }


async def get_interpolated_ctrain_positions(line: Optional[str] = None) -> List[dict]:
    updates = await get_trip_updates()
    store = get_store()
    if store is None:
        return []
    now = time.time()
    trains = []
    for update in updates.values():
        if update.route_id not in ("201", "202"):
            continue
        train = place_train(store, update, now)
        if train and (not line or train["line"].lower() == line.lower()):
            trains.append(train)
    return trains
