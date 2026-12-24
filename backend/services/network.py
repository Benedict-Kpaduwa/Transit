"""Map layers derived from the static schedule: stations, tracks, stops, shapes."""

import re
from collections import Counter
from typing import Dict, List, Optional

from services.gtfs_static import GtfsStore, Trip

LINES = {"RED": "201", "BLUE": "202"}


def _collection(features: List[dict]) -> dict:
    return {"type": "FeatureCollection", "features": features}


def _cached(store: GtfsStore, key, build):
    if key not in store.cache:
        store.cache[key] = build()
    return store.cache[key]


def station_name(platform: str) -> str:
    """'SB Victoria Park / Stampede CTrain Station' -> 'Victoria Park / Stampede Station'."""
    name = re.sub(r"^(NB|SB|EB|WB)\s+", "", platform)
    name = re.sub(r"\s*\b(CTrain|LRT)\b", "", name)
    name = re.sub(r"\s*\b(Station|Stn)\b\.?", "", name).strip(" -")
    return f"{name} Station"


def full_trips(store: GtfsStore, route_name: str) -> Dict[int, Trip]:
    """
    A representative end-to-end trip per direction: the most common shape among
    the trips that make the most stops. Short turns and detours lose out.
    """
    route_ids = store.route_ids(route_name)
    result: Dict[int, Trip] = {}
    for direction in (0, 1):
        trips = [
            t
            for rid in route_ids[:1]
            for t in store.trips_on_route(rid)
            if t.direction_id == direction and t.shape_id in store.shape_range
        ]
        if not trips:
            continue
        most = max(t.end - t.start for t in trips)
        full = [t for t in trips if t.end - t.start >= most * 0.9]
        shape = Counter(t.shape_id for t in full).most_common(1)[0][0]
        result[direction] = next(t for t in full if t.shape_id == shape)
    return result


def _line_stations(store: GtfsStore, line: str) -> List[dict]:
    """Stations in travel order. Downtown platforms differ by direction."""
    found: Dict[str, dict] = {}
    for trip in full_trips(store, LINES[line]).values():
        for row in range(trip.start, trip.end):
            stop = store.stops[store.stop_ids[store.st_stop[row]]]
            name = station_name(stop["stop_name"])
            # Platforms of one station are punctuated differently.
            key = re.sub(r"[^a-z0-9]", "", name.lower())
            entry = found.setdefault(key, {"name": name, "stops": {}})
            entry["stops"][stop["stop_id"]] = stop

    # Order by distance along one direction's track, which both share.
    trip = next(iter(full_trips(store, LINES[line]).values()), None)
    stations = []
    for entry in found.values():
        platforms = list(entry["stops"].values())
        lat = sum(s["stop_lat"] for s in platforms) / len(platforms)
        lon = sum(s["stop_lon"] for s in platforms) / len(platforms)
        spot = store.locate_on_shape(trip.shape_id, lon, lat)
        stations.append(
            {"name": entry["name"], "lat": lat, "lon": lon, "along": spot[0] if spot else 0,
             "stop_ids": sorted(entry["stops"])}
        )
    stations.sort(key=lambda s: s["along"])
    # Both lines read north/west end first.
    if stations and stations[0]["lon"] > stations[-1]["lon"]:
        stations.reverse()
    return stations


def stations_by_line(store: GtfsStore, line: Optional[str] = None) -> dict:
    """One feature per station per line, in order along the line."""

    def build() -> dict:
        features = []
        for key in [line] if line else LINES:
            for order, s in enumerate(_line_stations(store, key), 1):
                features.append(_station_feature(s, key, LINES[key], order))
        return _collection(features)

    return _cached(store, ("stations", line), build)


def stations(store: GtfsStore) -> dict:
    """One feature per physical station; shared ones are marked RED/BLUE."""

    def build() -> dict:
        merged: Dict[str, dict] = {}
        for f in stations_by_line(store)["features"]:
            p = f["properties"]
            seen = merged.get(p["name"])
            if seen is None:
                merged[p["name"]] = {**f, "properties": dict(p)}
            elif seen["properties"]["line"] != p["line"]:
                seen["properties"].update(line="RED/BLUE", route="201/202")
        return _collection(list(merged.values()))

    return _cached(store, "stations", build)


def _station_feature(s: dict, line: str, route: str, order: int) -> dict:
    return {
        "type": "Feature",
        "geometry": {
            "type": "Point",
            "coordinates": [round(s["lon"], 6), round(s["lat"], 6)],
        },
        "properties": {
            "name": s["name"],
            "stationnam": s["name"],
            "direction": "North/South" if line == "RED" else "West/East",
            "route": route,
            "line": line,
            "type": "LRT_STATION",
            "order": order,
            "stop_ids": s["stop_ids"],
        },
    }


def tracks(store: GtfsStore, line: Optional[str] = None) -> dict:
    def build() -> dict:
        features = []
        for key, route in LINES.items():
            if line and key != line:
                continue
            for direction, trip in full_trips(store, route).items():
                pts, _ = store.shape(trip.shape_id)
                features.append(
                    {
                        "type": "Feature",
                        "geometry": {"type": "LineString", "coordinates": pts.tolist()},
                        "properties": {
                            "line": key,
                            "route_id": route,
                            "direction": f"Towards {trip.headsign}",
                            "direction_id": direction,
                            "type": "LRT_TRACK",
                            "shape_id": trip.shape_id,
                        },
                    }
                )
        return _collection(features)

    return _cached(store, ("tracks", line), build)


def bus_stops(store: GtfsStore) -> dict:
    """Every stop with bus service, with the routes that serve it."""

    def build() -> dict:
        features = []
        for stop in store.stops.values():
            routes = [
                r for r in store.routes_at_stop(stop["stop_id"]) if r["vehicle_type"] == "Bus"
            ]
            if not routes:
                continue
            features.append(
                {
                    "type": "Feature",
                    "geometry": {
                        "type": "Point",
                        "coordinates": [stop["stop_lon"], stop["stop_lat"]],
                    },
                    "properties": {
                        "stop_id": stop["stop_id"],
                        "stop_name": stop["stop_name"],
                        "stop_code": stop["stop_code"],
                        "routes": [r["route_short_name"] for r in routes],
                        "route_names": [r["route_long_name"] for r in routes],
                        "type": "BUS",
                    },
                }
            )
        return _collection(features)

    return _cached(store, "bus_stops", build)


def route_shape(
    store: GtfsStore, route_name: str, direction: Optional[int] = None
) -> Optional[dict]:
    """A route's path. Both directions unless one is asked for."""
    trips = full_trips(store, route_name)
    if direction is not None:
        trips = {d: t for d, t in trips.items() if d == direction}
    if not trips:
        return None
    lines = [store.shape(t.shape_id)[0].tolist() for t in trips.values()]
    route = store.route(route_name)
    return {
        "type": "Feature",
        "geometry": (
            {"type": "LineString", "coordinates": lines[0]}
            if len(lines) == 1
            else {"type": "MultiLineString", "coordinates": lines}
        ),
        "properties": {
            "route_id": route["route_id"].split("-")[0],
            "route_short_name": route["route_short_name"],
            "route_long_name": route["route_long_name"],
            "vehicle_type": route["vehicle_type"],
            "color": route["color"],
            "headsigns": [t.headsign for t in trips.values()],
        },
    }
