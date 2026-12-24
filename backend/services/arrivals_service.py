"""
Departure boards: the published schedule with realtime predictions laid over
it. The realtime feed only covers trips already on the road, so a board built
from it alone is empty for most stops most of the time.
"""

import re
import time
from datetime import datetime
from typing import Dict, List, Optional

import numpy as np

from services.city import LOCAL_TZ
from services.gtfs_static import (
    GtfsStore,
    get_store,
    haversine_m,
    service_window,
)
from services import network
from services.realtime import TripUpdate, get_trip_updates, resolve

LOOKAHEAD_SECONDS = 3 * 3600
MAX_DELAY_SECONDS = 3600


def _now_iso() -> str:
    return datetime.now(LOCAL_TZ).isoformat()


def departures(
    store: GtfsStore, updates: Dict[str, TripUpdate], stop_id: str, now: float
) -> List[dict]:
    """Upcoming departures from a stop, soonest first."""
    rows = store.rows_for_stop(stop_id)
    if not len(rows):
        return []
    stop = store.stops[str(stop_id)]
    result, seen = [], set()
    for day in service_window(now):
        base = store.day_start(day)
        running = store.active_services(day)
        # Look back far enough to catch trips that are running late.
        when = base + store.st_dep[rows]
        near = rows[(when >= now - MAX_DELAY_SECONDS) & (when <= now + LOOKAHEAD_SECONDS)]
        for row in near.tolist():
            trip = store.trip_list[store.st_trip[row]]
            if trip.service_id not in running or row == trip.end - 1:
                continue  # not today, or the trip ends here
            planned = expected = base + int(store.st_dep[row])
            update = updates.get(trip.trip_id)
            live = None
            if update:
                if update.cancelled:
                    continue
                live = resolve(store, trip, update, now)
                if live and live.day != day:
                    live = None  # the update is about yesterday's run
            if live:
                if row < live.first_row or row in live.skipped:
                    continue  # already passed, or not stopping
                expected = live.times[row]
            if expected < now - 30 or (trip.trip_id, row) in seen:
                continue
            seen.add((trip.trip_id, row))
            route = store.routes[trip.route_id]
            delay = expected - planned
            minutes = max(0, int((expected - now) // 60))
            result.append(
                {
                    "trip_id": trip.trip_id,
                    "route_id": trip.route_id.split("-")[0],
                    "route_short_name": route["route_short_name"],
                    "vehicle_type": route["vehicle_type"],
                    "line": route["line"],
                    "color": route["color"],
                    "headsign": trip.headsign,
                    "vehicle_id": update.vehicle_id if live else None,
                    "stop_id": str(stop_id),
                    "stop_name": stop["stop_name"],
                    "arrival_time": datetime.fromtimestamp(expected, LOCAL_TZ).isoformat(),
                    "arrival_timestamp": expected,
                    "scheduled_timestamp": planned,
                    "realtime": live is not None,
                    "delay_seconds": delay,
                    "delay_minutes": round(delay / 60, 1),
                    "minutes_away": minutes,
                    "status": "Arriving" if minutes == 0 else f"{minutes} min",
                }
            )
    result.sort(key=lambda a: a["arrival_timestamp"])
    return result


def _stop_json(stop: dict) -> dict:
    return {
        "stop_id": stop["stop_id"],
        "stop_code": stop["stop_code"],
        "stop_name": stop["stop_name"],
        "coordinates": {"latitude": stop["stop_lat"], "longitude": stop["stop_lon"]},
    }


async def get_stop_arrivals(
    stop_id: str,
    limit: int = 10,
    route_filter: Optional[str] = None,
    vehicle_type_filter: Optional[str] = None,
) -> Optional[Dict]:
    updates = await get_trip_updates()
    store = get_store()
    stop = store.stops.get(str(stop_id)) if store else None
    if stop is None:
        return None
    found = departures(store, updates, str(stop_id), time.time())
    if route_filter:
        found = [a for a in found if route_filter in (a["route_short_name"], a["route_id"])]
    if vehicle_type_filter:
        found = [a for a in found if a["vehicle_type"] == vehicle_type_filter]
    return {
        "stop": _stop_json(stop),
        "routes_serving": store.routes_at_stop(stop_id),
        "arrivals": found[:limit],
        "total_arrivals": len(found),
        "timestamp": _now_iso(),
    }


def nearby_stops(
    store: GtfsStore,
    lat: float,
    lon: float,
    radius_m: float,
    vehicle_type: Optional[str] = None,
) -> List[dict]:
    """Served stops within a radius, nearest first."""
    # Cheap box filter, exact distance on what's left.
    dlat = radius_m / 111_000
    dlon = dlat / max(0.1, np.cos(np.radians(lat)))
    box = np.flatnonzero(
        (np.abs(store.stop_lat - lat) <= dlat) & (np.abs(store.stop_lon - lon) <= dlon)
    )
    result = []
    for i in box.tolist():
        stop = store.stops[store.stop_ids[i]]
        distance = haversine_m(lat, lon, stop["stop_lat"], stop["stop_lon"])
        routes = store.routes_at_stop(stop["stop_id"])
        if vehicle_type:
            routes = [r for r in routes if r["vehicle_type"] == vehicle_type]
        if distance <= radius_m and routes:
            result.append({**stop, "distance_meters": round(distance), "routes": routes})
    result.sort(key=lambda s: s["distance_meters"])
    return result


async def get_nearby_stops_with_arrivals(
    latitude: float,
    longitude: float,
    radius_meters: float = 500,
    limit_stops: int = 5,
    limit_arrivals_per_stop: int = 3,
    vehicle_type_filter: Optional[str] = None,
) -> Dict:
    updates = await get_trip_updates()
    store = get_store()
    now = time.time()
    candidates = (
        nearby_stops(store, latitude, longitude, radius_meters, vehicle_type_filter)
        if store
        else []
    )
    stops = []
    for s in candidates[:limit_stops]:
        found = [
            a
            for a in departures(store, updates, s["stop_id"], now)
            if not vehicle_type_filter or a["vehicle_type"] == vehicle_type_filter
        ]
        stops.append(
            {
                "stop": {**_stop_json(s), "distance_meters": s["distance_meters"]},
                "routes": [
                    {k: r[k] for k in ("route_short_name", "vehicle_type", "color")}
                    for r in s["routes"][:5]
                ],
                "arrivals": found[:limit_arrivals_per_stop],
            }
        )
    return {
        "location": {"latitude": latitude, "longitude": longitude},
        "radius_meters": radius_meters,
        "stops": stops,
        "total_stops_found": len(candidates),
        "timestamp": _now_iso(),
    }


_NOISE = {"station", "stn", "ctrain", "lrt", "sw", "nw", "ne", "se", "nb", "sb", "eb", "wb"}


def _name_key(name: str) -> str:
    """
    Compare station names across datasets that spell them differently:
    '8th Street SW Station' vs 'WB 8 Street SW Station'.
    """
    text = re.sub(r"(\d+)(st|nd|rd|th)\b", r"\1", name.lower())
    words = re.findall(r"[a-z0-9]+", text)
    return " ".join(w for w in words if w not in _NOISE)


def station_platforms(store: GtfsStore, station_name: str) -> List[dict]:
    """Train platforms belonging to a station name."""
    for feature in network.stations(store)["features"]:
        if feature["properties"]["name"] == station_name:
            return [store.stops[s] for s in feature["properties"]["stop_ids"]]
    target = _name_key(station_name)
    if not target:
        return []
    platforms = [
        s
        for s in store.stops.values()
        if any(r["vehicle_type"] == "CTrain" for r in store.routes_at_stop(s["stop_id"]))
    ]
    exact = [s for s in platforms if _name_key(s["stop_name"]) == target]
    if exact:
        return exact
    # 'Victoria Park/Stampede' vs 'Victoria Park - Stampede', 'SAIT/ACAD/Jubilee' ...
    wanted = target.split()
    def overlap(s: dict) -> float:
        have = set(_name_key(s["stop_name"]).split())
        return len(have & set(wanted)) / max(len(have | set(wanted)), 1)

    best = max(map(overlap, platforms), default=0)
    if best < 0.3:
        return []
    return [s for s in platforms if overlap(s) >= best - 1e-9]


async def get_station_arrivals(
    station_name: str, line: Optional[str] = None, limit: int = 10
) -> Optional[Dict]:
    updates = await get_trip_updates()
    store = get_store()
    platforms = station_platforms(store, station_name) if store else []
    if not platforms:
        return None
    now = time.time()
    found = [
        a
        for s in platforms
        for a in departures(store, updates, s["stop_id"], now)
        if a["vehicle_type"] == "CTrain"
        and (not line or a["line"].lower() == line.lower())
    ]
    found.sort(key=lambda a: a["arrival_timestamp"])
    return {
        "station": {
            "name": station_name,
            "stops": [
                {"stop_id": s["stop_id"], "stop_name": s["stop_name"]} for s in platforms
            ],
        },
        "line_filter": line,
        "arrivals": found[:limit],
        "total_arrivals": len(found),
        "timestamp": _now_iso(),
    }
