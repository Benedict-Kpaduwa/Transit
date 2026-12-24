"""
One trip, stop by stop, as it is running now, plus whole-day timetables.

The live view is what a rider following a trip needs: when their bus reaches
each stop, whether it has already gone, and whether it was cancelled.
"""

import time
from datetime import datetime, timedelta
from typing import List, Optional

import numpy as np

from services.arrivals_service import station_platforms
from services.ctrain_interpolation import place_train
from services.city import LOCAL_TZ
from services.gtfs_static import GtfsStore, Trip, get_store, service_window
from services.realtime import TripUpdate, get_trip_updates, get_vehicle_positions, resolve


def _scheduled_day(store: GtfsStore, trip: Trip, near: float):
    """The service day whose run of this trip is closest to `near`."""
    middle = int(store.st_dep[(trip.start + trip.end) // 2])
    days = service_window(near)
    days.append(days[-1] + timedelta(days=1))  # a trip planned for tomorrow
    running = [d for d in days if trip.service_id in store.active_services(d)]
    if not running:
        return None
    return min(running, key=lambda d: abs(store.day_start(d) + middle - near))


def trip_status(
    store: GtfsStore, trip: Trip, update: Optional[TripUpdate], now: float,
    near: Optional[float] = None,
) -> Optional[dict]:
    """
    Times at every stop of a trip. `near` is when the rider expects to be on
    it, which settles the day for trips that run more than once in the window.
    """
    day = _scheduled_day(store, trip, near or now)
    if day is None:
        return None
    live = None
    cancelled = False
    if update:
        cancelled = update.cancelled
        live = None if cancelled else resolve(store, trip, update, now)
        if live and live.day != day:
            live = None
    base = store.day_start(day)
    stops = []
    for row in range(trip.start, trip.end):
        stop = store.stops[store.stop_ids[store.st_stop[row]]]
        planned = base + int(store.st_dep[row])
        expected = live.times[row] if live else planned
        stops.append(
            {
                "stop_id": stop["stop_id"],
                "name": stop["stop_name"],
                "coordinates": [stop["stop_lon"], stop["stop_lat"]],
                "scheduled": planned,
                "time": expected,
                # The feed drops stops as they are passed; trust it over the clock.
                "passed": row < live.first_row if live else expected < now,
                "skipped": bool(live and row in live.skipped),
            }
        )
    route = store.routes[trip.route_id]
    return {
        "trip_id": trip.trip_id,
        "route_short_name": route["route_short_name"],
        "vehicle_type": route["vehicle_type"],
        "headsign": trip.headsign,
        "realtime": live is not None,
        "cancelled": cancelled,
        "delay_seconds": live.delay if live else 0,
        "stops": stops,
    }


async def get_trip_status(trip_id: str, near: Optional[float] = None) -> Optional[dict]:
    store = get_store()
    trip = store.trips.get(trip_id) if store else None
    if trip is None:
        return None
    now = time.time()
    update = (await get_trip_updates()).get(trip_id)
    status = trip_status(store, trip, update, now, near)
    if status is None:
        return None
    status["vehicle"] = None
    if status["realtime"]:
        if status["vehicle_type"] == "CTrain":
            status["vehicle"] = place_train(store, update, now)
        else:
            buses = await get_vehicle_positions("Bus")
            status["vehicle"] = next((b for b in buses if b["trip_id"] == trip_id), None)
    return status


# ----------------------------------------------------------------------
# Timetables, for reading without a connection
# ----------------------------------------------------------------------


def timetable(store: GtfsStore, stop_ids: List[str], now: float, days: int = 2) -> dict:
    """
    Every scheduled departure from some stops, today and the following days.

    Compact on purpose, because phones keep these: departures are
    [epoch, index into `services`] pairs.
    """
    today = datetime.fromtimestamp(now, LOCAL_TZ).date()
    services: List[dict] = []
    index: dict = {}
    found = set()
    for offset in range(-1, days):  # yesterday's service runs past midnight
        day = today + timedelta(days=offset)
        running = store.active_services(day)
        base = store.day_start(day)
        for stop_id in stop_ids:
            rows = store.rows_for_stop(stop_id)
            if not len(rows):
                continue
            for row in rows[np.asarray(base + store.st_dep[rows]) >= now - 60].tolist():
                trip = store.trip_list[store.st_trip[row]]
                if trip.service_id not in running or row == trip.end - 1:
                    continue
                route = store.routes[trip.route_id]
                key = (route["route_short_name"], trip.headsign)
                if key not in index:
                    index[key] = len(services)
                    services.append(
                        {
                            "route_short_name": route["route_short_name"],
                            "line": route["line"],
                            "vehicle_type": route["vehicle_type"],
                            "color": route["color"],
                            "headsign": trip.headsign,
                        }
                    )
                found.add((base + int(store.st_dep[row]), index[key]))
    return {
        "valid_until": store.day_start(today + timedelta(days=days)),
        "services": services,
        "departures": [list(d) for d in sorted(found)],
    }


def timetable_stops(
    store: GtfsStore, stop_id: Optional[str], station: Optional[str]
) -> List[str]:
    if station:
        return [s["stop_id"] for s in station_platforms(store, station)]
    return [stop_id] if stop_id in store.stops else []
