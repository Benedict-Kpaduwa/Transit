"""Mapbox: street directions with turn-by-turn steps, and geocoding."""

import logging
import re
import time
from typing import Dict, List, Optional, Tuple

import httpx
from config import settings
from services import language
from services.city import CITY
from services.gtfs_static import GtfsStore
from services.language import capital, tr
from services.network import plain, stations

log = logging.getLogger("transit.mapbox")

LngLat = Tuple[float, float]

_CACHE_SECONDS = 24 * 3600
_CACHE_SIZE = 2000
_directions_cache: Dict[tuple, Tuple[float, dict]] = {}


async def get_directions(
    origin: LngLat, destination: LngLat, mode: str = "walking"
) -> Optional[Dict]:
    """
    Street route between two (lng, lat) points:
    {distance, duration, geometry, steps[]}, or None if there isn't one.
    """
    if not settings.mapbox_access_token:
        return None
    profile = "driving-traffic" if mode == "driving" else mode
    lang = language.current()
    key = (*(round(v, 5) for v in (*origin, *destination)), mode, lang)
    # Driving depends on current traffic, so it isn't worth caching.
    hit = _directions_cache.get(key) if mode != "driving" else None
    if hit and time.time() - hit[0] < _CACHE_SECONDS:
        return hit[1]

    url = (
        f"https://api.mapbox.com/directions/v5/mapbox/{profile}/"
        f"{origin[0]},{origin[1]};{destination[0]},{destination[1]}"
    )
    params = {
        "access_token": settings.mapbox_access_token,
        "geometries": "geojson",
        "overview": "full",
        "steps": "true",
        "language": lang,
    }
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(url, params=params)
            response.raise_for_status()
            routes = response.json().get("routes") or []
    except Exception as e:
        # The URL holds the access token; log the kind of failure only.
        log.warning("Mapbox directions failed: %s", type(e).__name__)
        return None
    if not routes:
        return None

    route = routes[0]
    steps = []
    for leg in route.get("legs", []):
        for step in leg.get("steps", []):
            maneuver = step.get("maneuver", {})
            steps.append(
                {
                    "instruction": maneuver.get("instruction", ""),
                    "type": maneuver.get("type"),
                    "modifier": maneuver.get("modifier"),
                    "name": step.get("name", ""),
                    "distance": round(step.get("distance", 0)),
                    "duration": round(step.get("duration", 0)),
                    "location": maneuver.get("location"),
                }
            )
    result = {
        "distance": round(route["distance"]),
        "duration": round(route["duration"]),
        "geometry": route["geometry"],
        "steps": steps,
    }
    if mode != "driving":
        if len(_directions_cache) >= _CACHE_SIZE:
            _directions_cache.pop(next(iter(_directions_cache)))
        _directions_cache[key] = (time.time(), result)
    return result


def search_network(store: Optional[GtfsStore], query: str, limit: int = 3) -> List[dict]:
    """Train stations and stop numbers, which the street geocoder doesn't know."""
    if store is None:
        return []
    text = query.strip()
    stop = store.stops.get(text)
    if stop:
        return [
            {
                "name": stop["stop_name"],
                "place_name": tr("Stop {code}, {city}", code=stop["stop_code"], city=CITY.name),
                "coordinates": [stop["stop_lon"], stop["stop_lat"]],
                "type": "stop",
            }
        ]
    noise = {"station", "stn", "ctrain", "lrt", "c", "train", plain(CITY.rail)}
    words = [w for w in re.findall(r"[a-z0-9]+", plain(text)) if w not in noise]
    if not words or len("".join(words)) < 3:
        return []
    results = []
    for f in stations(store)["features"]:
        name = f["properties"]["name"]
        parts = re.findall(r"[a-z0-9]+", plain(name))
        if all(any(p.startswith(w) for p in parts) for w in words):
            lines = tr(" and ").join(tr(x) for x in f["properties"]["line_labels"])
            results.append(
                {
                    "name": name,
                    "place_name": capital(
                        tr("{rail} station, {lines}", rail=tr(CITY.rail), lines=lines)
                    ),
                    "coordinates": f["geometry"]["coordinates"],
                    "type": "station",
                }
            )
    return results[:limit]


async def geocode(store: Optional[GtfsStore], query: str) -> List[dict]:
    """Stations and stops first, then addresses and places from Mapbox."""
    local = search_network(store, query)
    if not settings.mapbox_access_token:
        if local:
            return local
        raise ValueError("Mapbox access token not configured")

    # Search Box, not the older v5 geocoder: that one no longer knows any
    # points of interest, so malls, hospitals and the airport went missing.
    # Deliberately no "proximity": it ranks a satellite office near the user
    # above the university campus they mean.
    params = {
        "access_token": settings.mapbox_access_token,
        "q": query.strip()[:200],
        "bbox": ",".join(map(str, CITY.bounds)),
        "country": "CA",
        "language": language.current(),
        "limit": 6,
    }
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(
                "https://api.mapbox.com/search/searchbox/v1/forward", params=params
            )
            response.raise_for_status()
            features = response.json().get("features", [])
    except Exception as e:
        log.warning("Mapbox search failed: %s", type(e).__name__)
        if local:
            return local
        raise RuntimeError("Address search is unavailable right now") from None

    results = list(local)
    for f in features:
        place = f["properties"]
        address = place.get("full_address") or place.get("place_formatted") or ""
        results.append(
            {
                "name": place["name"],
                "place_name": address.removesuffix(", Canada"),
                "coordinates": f["geometry"]["coordinates"],
                "type": place.get("feature_type", "unknown"),
            }
        )
    return results
