"""
Driving to a park and ride, or cycling to a station, and taking transit from
there.

The lots come from OpenStreetMap (see scripts/park_and_ride.py). Which one is
best depends on where the rider is going, so several are tried: each gets its
real driving time, then the timetable says when it would get them there.
"""

import asyncio
import json
import re
from pathlib import Path
from typing import Dict, List, Literal, NamedTuple, Optional, Tuple

from services import network, schedule_planner
from services.city import CITY
from services.gtfs_static import GtfsStore, haversine_m
from services.language import tr
from services.mapbox import get_directions

Access = Literal["walk", "car", "bike"]
LngLat = Tuple[float, float]

LOTS_FILE = Path(__file__).resolve().parent.parent / "park_and_ride.json"
# From the parked car or bicycle to the platform.
STOP_RADIUS_M = 400
# A lot is called after the station it is this close to.
STATION_RADIUS_M = 600
CANDIDATES = 4
OPTIONS = 3
# Going most of the way there, or parking next to it, isn't park and ride.
MAX_SHARE = 0.67
MIN_LEFT_M = 1500


class Way(NamedTuple):
    mode: str
    profile: str  # what Mapbox calls it
    parking_seconds: int  # to park and pay, or to lock up
    max_meters: float
    # When Mapbox can't say: metres a second, as the crow flies.
    speed: float
    instruction: str


WAYS = {
    "car": Way("drive", "driving", 300, 40_000, 8.0, "Drive to {place}"),
    "bike": Way("bike", "cycling", 120, 7_000, 3.3, "Cycle to {place}"),
}


class Place(NamedTuple):
    name: str
    is_station: bool  # named after one
    lat: float
    lon: float
    fee: Optional[str]  # "yes", "no", "some", or None when nobody has said
    walks: Dict[int, float]  # stop -> metres away


class Found(NamedTuple):
    way: Way
    place: Place
    directions: dict
    journey: list

    def first_segments(self, store: GtfsStore, origin: LngLat) -> List[dict]:
        """The drive or ride there, and the walk to the platform."""
        board = self.journey[0].to_stop
        stop = store.stops[board]
        walk = int(self.place.walks[store.stop_index[board]] / schedule_planner.WALK_SPEED)
        start, end = self.journey[0].start, self.journey[0].end
        arrive = start + self.directions["duration"]
        name = self.place.name
        if self.way.mode == "drive" and self.place.is_station:
            name = tr("{station} park and ride", station=name)
        parked = {
            "name": name, "stop_id": None,
            "coordinates": [self.place.lon, self.place.lat],
        }
        return [
            {
                "type": self.way.mode,
                "instruction": tr(self.way.instruction, place=name),
                "from": {
                    "name": tr("Your start point"), "stop_id": None, "coordinates": list(origin)
                },
                "to": parked,
                "distance": round(self.directions["distance"]),
                "duration": self.directions["duration"],
                "departure_time": start,
                "arrival_time": arrive,
                "geometry": self.directions["geometry"],
                "steps": self.directions["steps"],
                "parking_seconds": self.way.parking_seconds,
                "parking_fee": self.place.fee if self.way.mode == "drive" else None,
            },
            {
                "type": "walk",
                "instruction": "",
                "from": parked,
                "to": {
                    "name": stop["stop_name"], "stop_id": board,
                    "coordinates": [stop["stop_lon"], stop["stop_lat"]],
                },
                "distance": round(walk * 1.3),
                "duration": walk,
                "departure_time": end - walk,
                "arrival_time": end,
                "geometry": {
                    "type": "LineString",
                    "coordinates": [parked["coordinates"], [stop["stop_lon"], stop["stop_lat"]]],
                },
                "steps": [],
            },
        ]


def _stations(store: GtfsStore) -> List[Place]:
    places = []
    for f in network.stations(store)["features"]:
        lon, lat = f["geometry"]["coordinates"]
        walks = {
            store.stop_index[s]: haversine_m(
                lat, lon, store.stops[s]["stop_lat"], store.stops[s]["stop_lon"]
            )
            for s in f["properties"]["stop_ids"]
        }
        places.append(Place(f["properties"]["name"], True, lat, lon, None, walks))
    return places


def _tidy(name: str) -> str:
    return re.sub(r"\s*\((?:bus|free|reserved|north|south|east|west)\)|,.*$", "", name).strip()


def lots(store: GtfsStore) -> List[Place]:
    """Lots that this city's own transit stops at."""
    if "lots" not in store.cache:
        stations, found = _stations(store), []
        for lot in json.loads(LOTS_FILE.read_text("utf-8")).get(CITY.id, []):
            lat, lon = lot["lat"], lot["lon"]
            near = min(
                stations, key=lambda s: haversine_m(lat, lon, s.lat, s.lon), default=None
            )
            walks = {
                stop: meters
                for stop, meters in schedule_planner.walkable(store, lat, lon, STOP_RADIUS_M).items()
                if len(store.rows_for_stop(store.stop_ids[stop]))
            }
            at_station = near and haversine_m(lat, lon, near.lat, near.lon) <= STATION_RADIUS_M
            if at_station:
                for stop in near.walks:
                    s = store.stops[store.stop_ids[stop]]
                    walks[stop] = haversine_m(lat, lon, s["stop_lat"], s["stop_lon"])
            if not walks:
                continue
            name = near.name if at_station else _tidy(lot["name"]) or (
                store.stops[store.stop_ids[min(walks, key=walks.get)]]["stop_name"]
            )
            found.append(Place(name, bool(at_station), lat, lon, lot["fee"], walks))
        store.cache["lots"] = found
    return store.cache["lots"]


def candidates(
    places: List[Place], origin: LngLat, destination: LngLat, max_meters: float
) -> List[Place]:
    """The few worth trying: close to the start, and roughly on the way."""
    direct = haversine_m(origin[1], origin[0], destination[1], destination[0])
    scored = []
    for place in places:
        there = haversine_m(origin[1], origin[0], place.lat, place.lon)
        left = haversine_m(place.lat, place.lon, destination[1], destination[0])
        if there > min(max_meters, MAX_SHARE * direct) or left < MIN_LEFT_M:
            continue
        scored.append((there + 1.5 * max(0, there + left - direct), place))
    return [place for _, place in sorted(scored, key=lambda x: x[0])[:CANDIDATES]]


async def _travel(way: Way, origin: LngLat, place: Place) -> dict:
    there = (place.lon, place.lat)
    route = await get_directions(origin, there, way.profile)
    if route:
        return route
    meters = haversine_m(origin[1], origin[0], place.lat, place.lon)
    return {
        "distance": round(meters * 1.3),
        "duration": round(meters / way.speed),
        "geometry": {"type": "LineString", "coordinates": [list(origin), list(there)]},
        "steps": [],
    }


async def plan(
    store: GtfsStore, access: str, origin: LngLat, destination: LngLat,
    depart: Optional[int], arrive_by: Optional[int], avoid: schedule_planner.Avoid,
) -> List[Found]:
    """The best few ways, soonest arrival (or latest start) first."""
    way = WAYS[access]
    places = await asyncio.to_thread(lots if access == "car" else _stations, store)
    chosen = candidates(places, origin, destination, way.max_meters)
    travel = await asyncio.gather(*(_travel(way, origin, p) for p in chosen))
    starts = [
        {
            stop: t["duration"] + way.parking_seconds + meters / schedule_planner.WALK_SPEED
            for stop, meters in p.walks.items()
        }
        for p, t in zip(chosen, travel)
    ]
    journeys = await asyncio.to_thread(
        schedule_planner.plan_from, store, starts, destination, depart, arrive_by, avoid
    )
    found = [Found(way, p, t, j) for p, t, j in zip(chosen, travel, journeys) if j]

    def cost(f: Found) -> int:
        return -f.journey[0].start if arrive_by else f.journey[-1].end

    found.sort(key=lambda f: (cost(f), f.directions["duration"]))
    worth_it: List[Found] = []
    for f in found:
        # Driving further to get there later is no choice at all.
        if all(f.directions["duration"] < w.directions["duration"] for w in worth_it):
            worth_it.append(f)
    return worth_it[:OPTIONS]
