"""
Trip planning: the Transit API when it is configured and answering, the
published schedule otherwise. Both produce the same route shape, with real
stop names and times, the ridden part of the route, and walking directions.
"""

import asyncio
import logging
import re
import time
from datetime import datetime
from typing import Dict, List, Optional, Tuple

import httpx
import polyline
from config import settings
from services import schedule_planner
from services.city import CITY, LOCAL_TZ
from services.gtfs_static import GtfsStore, get_store, haversine_m, tidy_headsign, tidy_stop_name
from services.mapbox import get_directions
from services.realtime import get_alerts

log = logging.getLogger("transit.trips")

TRANSIT_API_PLAN_URL = "https://external.transitapp.com/v3/public/plan"
PLAN_CACHE_SECONDS = 60
_plan_cache: Dict[tuple, Tuple[float, dict]] = {}

LngLat = Tuple[float, float]


# ----------------------------------------------------------------------
# Formatting
# ----------------------------------------------------------------------


def fmt_duration(seconds: float) -> str:
    minutes = max(0, round(seconds / 60))
    if minutes < 60:
        return f"{minutes} min"
    hours, rest = divmod(minutes, 60)
    return f"{hours}h {rest}min" if rest else f"{hours}h"


def fmt_distance(meters: float) -> str:
    if meters >= 1000:
        return f"{meters / 1000:.1f} km"
    return f"{round(meters / 10) * 10 if meters >= 100 else round(meters)} m"


def _fare_text(fare: Optional[dict]) -> str:
    value = ((fare or {}).get("low_price") or {}).get("value")
    return f"${value:.2f}" if isinstance(value, (int, float)) else ""


def _place(name: str, lon: float, lat: float, stop_id: Optional[str] = None) -> dict:
    return {
        "name": name,
        "stop_id": stop_id,
        "coordinates": [round(lon, 6), round(lat, 6)],
    }


# ----------------------------------------------------------------------
# Segments (shared by both planners)
# ----------------------------------------------------------------------


def _walk_segment(
    start: dict, end: dict, meters: float, depart: int, arrive: int,
    coordinates: Optional[List[List[float]]] = None,
) -> dict:
    if not coordinates or len(coordinates) < 2:
        coordinates = [start["coordinates"], end["coordinates"]]
    return {
        "type": "walk",
        "instruction": "",  # written by _finish_walk
        "from": start,
        "to": end,
        "distance": round(meters),
        "duration": max(0, arrive - depart),
        "departure_time": depart,
        "arrival_time": arrive,
        "geometry": {"type": "LineString", "coordinates": coordinates},
        "steps": [],
    }


def _transit_segment(
    *, vehicle_type: str, short_name: str, long_name: str, line: Optional[str],
    color: str, headsign: str, route_id: str, trip_id: Optional[str],
    stops: List[dict], coordinates: List[List[float]], realtime: bool, delay: int,
    later: Optional[List[int]] = None, step_free: Optional[bool] = None,
) -> dict:
    if vehicle_type == "CTrain":
        ours = any(line == x.label for x in CITY.lines)
        what = f"the {line or CITY.rail}" if ours or not line else f"the {line} train"
        if ours and re.search(r"\d$", line):
            what = line  # "Line 1"
    elif short_name.upper().startswith("M") and line:
        what = line  # "MAX Orange"
    else:
        what = f"Route {short_name}"
    towards = f" towards {headsign}" if headsign else ""
    first, last = stops[0], stops[-1]
    if len(coordinates) < 2:
        coordinates = [s["coordinates"] for s in stops]
    return {
        "type": "transit",
        "instruction": f"Take {what}{towards}",
        "vehicle_type": vehicle_type,
        "route_id": route_id,
        "route_short_name": short_name,
        "route_long_name": long_name,
        "line": line,
        "headsign": headsign,
        "color": color,
        "trip_id": trip_id,
        "from": {k: first[k] for k in ("name", "stop_id", "coordinates")},
        "to": {k: last[k] for k in ("name", "stop_id", "coordinates")},
        "num_stops": len(stops) - 1,
        "stops": stops,
        "distance": round(_length_m(coordinates)),
        "duration": max(0, last["time"] - first["time"]),
        "departure_time": first["time"],
        "arrival_time": last["time"],
        "realtime": realtime,
        "delay_seconds": delay,
        "later_departures": later or [],
        # None when nobody says; the published schedule never does.
        "step_free": step_free,
        "geometry": {"type": "LineString", "coordinates": coordinates},
        "alerts": [],
    }


def _length_m(coords: List[List[float]]) -> float:
    return sum(haversine_m(a[1], a[0], b[1], b[0]) for a, b in zip(coords, coords[1:]))


async def _finish_walk(segment: dict) -> None:
    """Name the walk and add street-level directions to it."""
    target = segment["to"]["name"]
    start, end = segment["from"], segment["to"]
    if start.get("stop_id") and end.get("stop_id") and segment["distance"] < 60:
        segment["instruction"] = f"Change at {target}"
        return
    if segment["distance"] >= 30:
        route = await get_directions(tuple(start["coordinates"]), tuple(end["coordinates"]))
        # A much longer street route means the planner knows a path that
        # Mapbox doesn't (a station concourse, a +15): keep the planner's.
        if route and route["distance"] <= max(segment["distance"] * 1.6, segment["distance"] + 150):
            segment["geometry"] = route["geometry"]
            segment["steps"] = route["steps"]
            segment["distance"] = route["distance"]
    segment["instruction"] = f"Walk {fmt_distance(segment['distance'])} to {target}"


def _mode_chips(segments: List[dict]) -> List[dict]:
    chips = []
    for s in segments:
        minutes = max(1, round(s["duration"] / 60))
        if s["type"] == "walk":
            if s["distance"] >= 60:
                chips.append({"type": "walk", "minutes": minutes})
        else:
            train = s["vehicle_type"] == "CTrain"
            chips.append(
                {
                    "type": "train" if train else "bus",
                    "label": s["route_short_name"],
                    "color": s["color"],
                    "minutes": minutes,
                }
            )
    return chips


async def _finish_route(
    route_id: str, segments: List[dict], fare: str, alerts: List[dict]
) -> dict:
    await asyncio.gather(*(_finish_walk(s) for s in segments if s["type"] == "walk"))
    # Zero-length walks are the planner's bookkeeping, not something to do.
    segments = [
        s for s in segments
        if s["type"] == "transit" or s["distance"] >= 20 or s["instruction"].startswith("Change")
    ] or segments
    rides = [s for s in segments if s["type"] == "transit"]
    for ride in rides:
        stop_ids = {ride["from"]["stop_id"], ride["to"]["stop_id"]}
        # Trips say "Red" where alerts say "201".
        store = get_store()
        route = store.route(ride["route_id"]) if store else None
        names = {ride["route_short_name"], route["route_short_name"] if route else None}
        ride["alerts"] = [
            {"id": a["id"], "title": a["title"], "description": a["description"]}
            for a in alerts
            if names & set(a["routes"])
            and (not a["stops"] or stop_ids & set(a["stops"]))
        ]
    walking = sum(s["distance"] for s in segments if s["type"] == "walk")
    depart, arrive = segments[0]["departure_time"], segments[-1]["arrival_time"]
    return {
        "id": route_id,
        "segments": segments,
        "mode_chips": _mode_chips(segments),
        "summary": {
            "total_duration": arrive - depart,
            "total_duration_text": fmt_duration(arrive - depart),
            "total_walking_distance": walking,
            "total_walking_distance_text": fmt_distance(walking),
            "transit_line": " → ".join(s["line"] or s["route_short_name"] for s in rides) or None,
            "transit_type": rides[0]["vehicle_type"] if rides else None,
            "num_transfers": max(0, len(rides) - 1),
            "fare": fare if rides else "",
            "depart_at": depart,
            "arrive_at": arrive,
            "realtime": any(s["realtime"] for s in rides),
        },
    }


# ----------------------------------------------------------------------
# Transit API
# ----------------------------------------------------------------------


async def _fetch_transit_api(
    origin: LngLat, destination: LngLat, leave_time: Optional[int],
    arrive_by: Optional[int], accessibility: str,
) -> Optional[dict]:
    if not settings.transit_api_key:
        return None
    params = {
        "from_lat": origin[1], "from_lon": origin[0],
        "to_lat": destination[1], "to_lon": destination[0],
        "primary_mode": "transit",
        "include_directions": "true",
        "accessibility": accessibility,
    }
    if arrive_by:
        params["arrival_time"] = arrive_by
    else:
        params["leave_time"] = leave_time or int(time.time())
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            response = await client.get(
                TRANSIT_API_PLAN_URL,
                params=params,
                headers={"apiKey": settings.transit_api_key, "Accept": "application/json"},
            )
        if response.status_code != 200:
            log.warning("Transit API returned %s; using the schedule", response.status_code)
            return None
        return response.json()
    except Exception as e:
        log.warning("Transit API failed (%s); using the schedule", type(e).__name__)
        return None


def _match_itinerary(leg: dict, departure: dict) -> Tuple[dict, dict]:
    """The (route, itinerary) a departure runs on; a leg can list several."""
    wanted = (departure.get("plan_details") or {}).get("internal_itinerary_id")
    options = [(r, i) for r in leg.get("routes") or [] for i in r.get("itineraries") or []]
    for route, itinerary in options:
        if (itinerary.get("plan_details") or {}).get("internal_itinerary_id") == wanted:
            return route, itinerary
    if options:
        return options[0]
    return (leg.get("routes") or [{}])[0], {}


def _decode(encoded: Optional[str]) -> List[List[float]]:
    try:
        return [[lon, lat] for lat, lon in polyline.decode(encoded)] if encoded else []
    except Exception:
        return []


def _step_free(departure: dict, board: dict, alight: dict) -> Optional[bool]:
    """GTFS convention: 1 is accessible, 2 is not, anything else is unknown."""
    flags = (
        departure.get("wheelchair_accessible"),
        board.get("wheelchair_boarding"),
        alight.get("wheelchair_boarding"),
    )
    if 2 in flags:
        return False
    return True if all(f == 1 for f in flags) else None


def _transit_leg(leg: dict, store: Optional[GtfsStore]) -> Optional[dict]:
    departures = [d for d in leg.get("departures") or [] if not d.get("is_cancelled")]
    if not departures:
        return None
    departure = departures[0]
    route, itinerary = _match_itinerary(leg, departure)
    details = itinerary.get("plan_details") or {}
    first, last = details.get("start_stop_offset", 0), details.get("end_stop_offset")
    raw_stops = (itinerary.get("stops") or [])[first : None if last is None else last + 1]
    if len(raw_stops) < 2:
        return None
    items = (departure.get("plan_details") or {}).get("stop_schedule_items") or []
    if len(items) != len(raw_stops):
        items = [{} for _ in raw_stops]

    stops = []
    clock = leg["start_time"]
    for s, item in zip(raw_stops, items):
        clock = max(clock, item.get("departure_time") or clock)
        stops.append(
            {
                **_place(
                    tidy_stop_name(s.get("stop_name", "")), s["stop_lon"], s["stop_lat"],
                    s.get("raw_stop_id") or s.get("stop_code"),
                ),
                "time": clock,
            }
        )
    stops[0]["time"], stops[-1]["time"] = leg["start_time"], leg["end_time"]

    short = str(route.get("route_short_name") or "")
    known = store.route(route.get("real_time_route_id") or short) if store else None
    known = known or (store.route(short) if store else None)
    is_rail = route.get("route_type") in (0, 1, 2)
    if known and route.get("route_type") is not None and (known["route_type"] in (0, 1, 2)) != is_rail:
        known = None  # another agency's: York Region's bus 1 isn't Toronto's Line 1
    if known:
        color, line = known["color"], known["line_label"]
        is_train = known["vehicle_type"] == "CTrain"
        short = known["line"] if is_train else short
    else:
        color = f"#{route['route_color']}" if route.get("route_color") else "#22c55e"
        is_train = route.get("route_type") in (1, 2)
        # Another agency's train, such as GO's "Barrie".
        line = (route.get("route_long_name") or short) if is_train else None
    return _transit_segment(
        vehicle_type="CTrain" if is_train else "Bus",
        short_name=short,
        long_name=route.get("route_long_name") or "",
        line=line,
        color=color,
        headsign=tidy_headsign(
            itinerary.get("headsign") or itinerary.get("direction_headsign") or "", short
        ),
        route_id=known["route_id"].split("-")[0] if known else short,
        trip_id=departure.get("rt_trip_id"),
        stops=stops,
        coordinates=_decode(details.get("plan_shape")),
        realtime=bool(departure.get("is_real_time")),
        delay=int(
            (departure.get("departure_time") or 0)
            - (departure.get("scheduled_departure_time") or departure.get("departure_time") or 0)
        ),
        later=[d["departure_time"] for d in departures[1:3] if d.get("departure_time")],
        step_free=_step_free(departure, raw_stops[0], raw_stops[-1]),
    )


def transform_transit_result(
    result: dict, origin: LngLat, destination: LngLat, store: Optional[GtfsStore]
) -> Optional[List[dict]]:
    """One Transit API itinerary as our segments, or None if unusable."""
    legs = result.get("legs") or []
    rides = [_transit_leg(leg, store) if leg.get("leg_mode") == "transit" else None for leg in legs]
    if any(leg.get("leg_mode") == "transit" and not r for leg, r in zip(legs, rides)):
        return None

    segments: List[dict] = []
    for i, leg in enumerate(legs):
        if rides[i]:
            segments.append(rides[i])
        elif leg.get("leg_mode") == "walk":
            before = next((r for r in reversed(rides[:i]) if r), None)
            after = next((r for r in rides[i + 1 :] if r), None)
            segments.append(
                _walk_segment(
                    dict(before["to"]) if before else _place("Your start point", *origin),
                    dict(after["from"]) if after else _place("your destination", *destination),
                    leg.get("distance") or 0,
                    leg["start_time"], leg["end_time"],
                    _decode(leg.get("polyline")),
                )
            )
        else:
            return None  # a mode we can't describe
    return segments or None


# ----------------------------------------------------------------------
# Schedule
# ----------------------------------------------------------------------


def journey_segments(
    store: GtfsStore, journey: list, origin: LngLat, destination: LngLat
) -> List[dict]:
    def stop_place(stop_id: str) -> dict:
        s = store.stops[stop_id]
        return _place(s["stop_name"], s["stop_lon"], s["stop_lat"], stop_id)

    segments = []
    for leg in journey:
        if isinstance(leg, schedule_planner.Walk):
            segments.append(
                _walk_segment(
                    stop_place(leg.from_stop) if leg.from_stop else _place("Your start point", *origin),
                    stop_place(leg.to_stop) if leg.to_stop else _place("your destination", *destination),
                    leg.meters * 1.3, leg.start, leg.end,
                )
            )
            continue
        route = store.routes[leg.trip.route_id]
        is_train = route["vehicle_type"] == "CTrain"
        stops = [
            {
                **stop_place(store.stop_ids[store.st_stop[row]]),
                "time": leg.base + int(store.st_dep[row]),
            }
            for row in range(leg.row_on, leg.row_off + 1)
        ]
        stops[-1]["time"] = leg.end
        segments.append(
            _transit_segment(
                vehicle_type=route["vehicle_type"],
                short_name=route["line"] if is_train else route["route_short_name"],
                long_name=route["route_long_name"],
                line=route["line_label"],
                color=route["color"],
                headsign=leg.trip.headsign,
                route_id=leg.trip.route_id.split("-")[0],
                trip_id=leg.trip.trip_id,
                stops=stops,
                coordinates=store.shape_slice(
                    leg.trip.shape_id,
                    float(store.st_dist[leg.row_on]), float(store.st_dist[leg.row_off]),
                ),
                realtime=False,
                delay=0,
            )
        )
    return segments


# ----------------------------------------------------------------------
# Entry point
# ----------------------------------------------------------------------


async def plan_trip(
    origin: LngLat,
    destination: LngLat,
    leave_time: Optional[int] = None,
    arrive_by: Optional[int] = None,
    accessibility: str = "none",
) -> dict:
    """Plan a trip between two (lng, lat) points."""
    # Repeats within a minute (both layouts mounted, a double tap) are free.
    key = (
        *(round(v, 5) for v in (*origin, *destination)), leave_time, arrive_by, accessibility,
    )
    hit = _plan_cache.get(key)
    if hit and time.time() - hit[0] < PLAN_CACHE_SECONDS:
        return hit[1]

    store = get_store()
    raw, alerts = await asyncio.gather(
        _fetch_transit_api(origin, destination, leave_time, arrive_by, accessibility),
        get_alerts(),
    )
    source = "transit_api"
    options: List[Tuple[List[dict], str]] = []
    for result in (raw or {}).get("results") or []:
        try:
            segments = transform_transit_result(result, origin, destination, store)
        except (KeyError, TypeError, ValueError, IndexError):
            log.exception("Unexpected Transit API itinerary")
            continue
        if segments:
            options.append((segments, _fare_text(result.get("fare"))))

    if not options:
        source = "schedule"
        if store is None:
            return {
                "success": False,
                "error": "The transit schedule is still loading. Try again in a moment.",
            }
        journeys = await asyncio.to_thread(
            schedule_planner.plan, store, origin, destination,
            leave_time or int(time.time()), arrive_by,
        )
        options = [
            (journey_segments(store, j, origin, destination), CITY.fare) for j in journeys
        ]
    if not options:
        return {"success": False, "error": "No transit route found between these places."}

    routes = await asyncio.gather(
        *(
            _finish_route(f"route-{i}", segments, fare, alerts or [])
            for i, (segments, fare) in enumerate(options)
        )
    )
    plan = {
        "success": True,
        "source": source,
        "origin": {"coordinates": list(origin)},
        "destination": {"coordinates": list(destination)},
        "routes": routes,
        # The first route again, for clients that show only one.
        "segments": routes[0]["segments"],
        "summary": routes[0]["summary"],
        "timestamp": datetime.now(LOCAL_TZ).isoformat(),
    }
    now = time.time()
    for old in [k for k, (at, _) in _plan_cache.items() if now - at >= PLAN_CACHE_SECONDS]:
        del _plan_cache[old]
    _plan_cache[key] = (now, plan)
    return plan
