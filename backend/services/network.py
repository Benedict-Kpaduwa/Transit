"""Map layers derived from the static schedule: stations, tracks, stops, shapes."""

import re
import unicodedata
from collections import Counter
from typing import Dict, List, Optional, Tuple

from services.city import CITY, Line
from services.gtfs_static import GtfsStore, Trip

LINES = {line.key: line for line in CITY.lines}


def _collection(features: List[dict]) -> dict:
    return {"type": "FeatureCollection", "features": features}


def _cached(store: GtfsStore, key, build):
    if key not in store.cache:
        store.cache[key] = build()
    return store.cache[key]


def station_name(platform: str) -> str:
    """'SB Victoria Park / Stampede CTrain Station' -> 'Victoria Park / Stampede Station'."""
    name = re.sub(r"^(NB|SB|EB|WB)\s+", "", platform)
    # What follows names the platform: "@ Platform 2", "- Eastbound Platform".
    name = re.sub(
        r"\s*(@ .*|Unload Only|-?\s*\b(\w+bound|Subway|LRT)( Platform)?( Towards .*)?|-?\s*Zone \w)$",
        "", name,
    )
    name = re.sub(r"(?i)\s*\bO-TRAIN\b.*$", "", name)
    name = re.sub(r"\s*\b(CTrain|LRT)\b", "", name)
    if re.match(r"Station ", name):  # Montréal's, as said there: "Station Monk"
        return name.strip()
    name = re.sub(r"\s*\b(Station|Stn|Stop)\b\.?", "", name).strip(" -")
    return f"{name} Station"


def plain(text: str) -> str:
    """Lower case, without accents: people type "cote-vertu"."""
    letters = unicodedata.normalize("NFKD", text.lower())
    return "".join(c for c in letters if not unicodedata.combining(c))


def _spelling(name: str) -> str:
    """For comparing names: one station's platforms are punctuated differently."""
    return re.sub(r"[^a-z0-9]", "", plain(name))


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


def line_trips(store: GtfsStore, route_name: str) -> List[Trip]:
    """Enough trips to see every branch of a line, the fullest first."""
    route_ids = store.route_ids(route_name)[:1]
    trips = [
        t for rid in route_ids for t in store.trips_on_route(rid) if t.shape_id in store.shape_range
    ]
    found = list(full_trips(store, route_name).values())
    seen = {(t.direction_id, s) for t in found for s in _stops_of(store, t)}
    patterns = Counter((t.direction_id, _stops_of(store, t)) for t in trips)
    examples = {(t.direction_id, _stops_of(store, t)): t for t in trips}
    for (direction, stops), count in patterns.most_common():
        # A few odd trips, to a depot say, don't make a branch.
        if count < len(trips) * 0.05:
            break
        if any((direction, s) not in seen for s in stops):
            found.append(examples[direction, stops])
            seen |= {(direction, s) for s in stops}
    return found


def _stops_of(store: GtfsStore, trip: Trip) -> tuple:
    return tuple(store.st_stop[trip.start : trip.end].tolist())


def _middle(station: dict) -> Tuple[float, float]:
    platforms = station["stops"].values()
    return (
        sum(s["stop_lat"] for s in platforms) / len(platforms),
        sum(s["stop_lon"] for s in platforms) / len(platforms),
    )


def _line_stations(store: GtfsStore, line: str) -> List[dict]:
    """
    Stations in travel order, west end first; then those of each branch, going
    out along it. Downtown platforms differ by direction.
    """
    trips = line_trips(store, LINES[line].route)
    if not trips:
        return []
    found: Dict[str, dict] = {}
    for trip in trips:
        for row in range(trip.start, trip.end):
            stop = store.stops[store.stop_ids[store.st_stop[row]]]
            name = station_name(stop["stop_name"])
            entry = found.setdefault(_spelling(name), {"name": name, "stops": {}})
            entry["stops"][stop["stop_id"]] = stop

    def order_of(trip: Trip) -> List[str]:
        names = [
            _spelling(station_name(store.stops[store.stop_ids[i]]["stop_name"]))
            for i in _stops_of(store, trip)
        ]
        return list(dict.fromkeys(names))

    main, branches = order_of(trips[0]), []
    for trip in trips[1:]:
        stops = order_of(trip)
        shared = [i for i, key in enumerate(stops) if key in main or key in branches]
        first, last = (shared[0], shared[-1]) if shared else (0, len(stops) - 1)
        main += [key for key in stops[first : last + 1] if key not in main and key not in branches]
        branches += [*reversed(stops[:first]), *stops[last + 1 :]]

    def along(key: str) -> float:
        lat, lon = _middle(found[key])
        spot = store.locate_on_shape(trips[0].shape_id, lon, lat)
        return spot[0] if spot else 0

    main.sort(key=along)
    if _middle(found[main[0]])[1] > _middle(found[main[-1]])[1]:
        main.reverse()
    order = list(dict.fromkeys(main + branches))

    stations = []
    for key in order:
        lat, lon = _middle(found[key])
        stations.append(
            {"name": found[key]["name"], "lat": lat, "lon": lon, "stop_ids": sorted(found[key]["stops"])}
        )
    return stations


def stations_by_line(store: GtfsStore, line: Optional[str] = None) -> dict:
    """One feature per station per line, in order along the line."""

    def build() -> dict:
        features = []
        for key in [line] if line else LINES:
            for order, s in enumerate(_line_stations(store, key), 1):
                features.append(_station_feature(s, LINES[key], order))
        return _collection(features)

    return _cached(store, ("stations", line), build)


def stations(store: GtfsStore) -> dict:
    """One feature per physical station; shared ones name every line: "RED/BLUE"."""

    def build() -> dict:
        merged: Dict[str, dict] = {}
        for f in stations_by_line(store)["features"]:
            p = f["properties"]
            seen = merged.get(_spelling(p["name"]))
            if seen is None:
                merged[_spelling(p["name"])] = {
                    **f, "properties": {**p, "line_labels": [p["line_label"]]}
                }
                continue
            all_lines = seen["properties"]
            if p["line"] not in all_lines["line"].split("/"):
                all_lines["line"] += f"/{p['line']}"
                all_lines["route"] += f"/{p['route']}"
                all_lines["line_labels"].append(p["line_label"])
            all_lines["stop_ids"] = sorted({*all_lines["stop_ids"], *p["stop_ids"]})
        return _collection(list(merged.values()))

    return _cached(store, "stations", build)


def _station_feature(s: dict, line: Line, order: int) -> dict:
    return {
        "type": "Feature",
        "geometry": {
            "type": "Point",
            "coordinates": [round(s["lon"], 6), round(s["lat"], 6)],
        },
        "properties": {
            "name": s["name"],
            "stationnam": s["name"],
            "route": line.route,
            "line": line.key,
            "line_name": line.name,
            "line_label": line.label,
            "color": line.color,
            "type": "LRT_STATION",
            "order": order,
            "stop_ids": s["stop_ids"],
        },
    }


def tracks(store: GtfsStore, line: Optional[str] = None) -> dict:
    def build() -> dict:
        features = []
        for key, info in LINES.items():
            if line and key != line:
                continue
            for trip in line_trips(store, info.route):
                pts, _ = store.shape(trip.shape_id)
                features.append(
                    {
                        "type": "Feature",
                        "geometry": {"type": "LineString", "coordinates": pts.tolist()},
                        "properties": {
                            "line": key,
                            "line_name": info.name,
                            "color": info.color,
                            "route_id": info.route,
                            "direction": f"Towards {trip.headsign}",
                            "direction_id": trip.direction_id,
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
