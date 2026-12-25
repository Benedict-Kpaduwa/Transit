"""
The city this process serves.

One process runs per city, so nothing here is ever looked up per request, and
trouble with one city's data can't reach another. /cities.json describes them
all; the web and iOS apps and the server's start script read the same file.
"""

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional
from zoneinfo import ZoneInfo

from config import settings

# Beside backend/ in the repository, and at / in the image.
CITIES_FILE = Path(__file__).resolve().parent.parent.parent / "cities.json"


@dataclass(frozen=True)
class Line:
    """A rail line. `route` is its GTFS id, short name or long name."""

    name: str  # "Red", as shown on a badge
    label: str  # "Red Line", as said in a sentence
    route: str
    color: str

    @property
    def key(self) -> str:
        return self.name.upper()


@dataclass(frozen=True)
class City:
    id: str
    name: str
    region: str
    agency: str
    timezone: str
    center: List[float]
    bounds: List[float]  # west, south, east, north
    rail: str  # what people there call it: "CTrain", "Métro"
    lines: List[Line]
    feeds: dict
    fixed_clock: Optional[dict] = None  # for devices; the server's time zones are current
    fare: str = ""  # adult fare, for trips planned without the Transit API

    def line_of(self, route_id: str, short: str, long: str) -> Optional[Line]:
        names = {route_id.split("-")[0].lower(), short.lower(), long.lower()}
        return next((x for x in self.lines if x.route.lower() in names), None)

    def contains(self, lat: float, lon: float) -> bool:
        west, south, east, north = self.bounds
        return south < lat < north and west < lon < east

    def feed(self, name: str) -> Optional["FeedAddress"]:
        """Where a live feed is, or None if there isn't one or its key isn't set."""
        url, key = self.feeds.get(name), self.feeds.get("key")
        if not url:
            return None
        if not key:
            return FeedAddress(url)
        secret = getattr(settings, key["setting"])
        if not secret:
            return None
        return FeedAddress(url, **{"params" if key["in"] == "query" else "headers": {key["name"]: secret}})


@dataclass(frozen=True)
class FeedAddress:
    url: str
    params: Dict[str, str] = field(default_factory=dict)
    headers: Dict[str, str] = field(default_factory=dict)


def load(city_id: str) -> City:
    for entry in json.loads(CITIES_FILE.read_text("utf-8")):
        if entry["id"] == city_id:
            return City(**{**entry, "lines": [Line(**x) for x in entry["lines"]]})
    raise ValueError(f"No city called {city_id!r} in {CITIES_FILE.name}")


CITY = load(settings.city)
# Schedules are in local wall-clock time; servers usually run in UTC.
LOCAL_TZ = ZoneInfo(CITY.timezone)

