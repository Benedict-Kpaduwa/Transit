"""
GTFS-Realtime feeds: vehicle positions, trip updates and service alerts.

The feeds are sparse, so each entity is joined to the static schedule:
  * vehicle positions carry only a trip id, vehicle id and lat/lon. Route,
    headsign and bearing come from the trip and its shape.
  * trip updates carry predicted times but no delay, so delay is measured
    against the schedule. Stops already passed are dropped from the update,
    and some downtown stops carry nonsense times that must be ignored.
"""

import asyncio
import html
import logging
import re
import time
from datetime import date
from typing import Dict, List, NamedTuple, Optional, Tuple

import httpx
from google.transit import gtfs_realtime_pb2 as pb

from services import language
from services.city import CITY, FeedAddress
from services.gtfs_static import GtfsStore, Trip, get_store, service_window
from services.language import tr

log = logging.getLogger("transit.realtime")

REFRESH_SECONDS = 10
ALERT_REFRESH_SECONDS = 120
# After this long without a good fetch, old positions are worse than none.
MAX_STALE_SECONDS = 180
# A bus further than this from its scheduled shape is on detour: no bearing.
MAX_OFF_SHAPE_M = 120


class TripUpdate(NamedTuple):
    trip_id: str
    route_id: str
    vehicle_id: Optional[str]
    cancelled: bool
    # (stop_id, predicted epoch or None, skipped), in travel order
    stops: Tuple[Tuple[str, Optional[int], bool], ...]


class LiveTrip(NamedTuple):
    """A trip update resolved against the schedule."""

    day: date
    first_row: int  # first stop_times row not yet passed
    times: Dict[int, int]  # row -> expected epoch, for every row of the trip
    skipped: frozenset  # rows the vehicle won't serve
    delay: int  # seconds behind schedule at first_row


class _Feed:
    """A polled feed that keeps its last good value through failed fetches."""

    def __init__(self, address: Optional[FeedAddress], interval: float):
        self.address, self.interval = address, interval
        self.message: Optional[pb.FeedMessage] = None
        self.fetched_at = 0.0
        self.tried_at = 0.0
        self.lock = asyncio.Lock()

    async def get(self) -> Optional[pb.FeedMessage]:
        if self.address is None:
            return None  # this city doesn't publish it, or its key isn't set
        async with self.lock:
            if time.time() - self.tried_at >= self.interval:
                self.tried_at = time.time()
                try:
                    async with httpx.AsyncClient(timeout=15, follow_redirects=True) as c:
                        r = await c.get(
                            self.address.url, params=self.address.params or None,
                            headers=self.address.headers,
                        )
                        r.raise_for_status()
                    # Parsing also catches the portal's occasional truncated body.
                    message = pb.FeedMessage()
                    message.ParseFromString(r.content)
                    if not r.content:
                        raise ValueError("empty feed")
                    self.message, self.fetched_at = message, time.time()
                except Exception as e:
                    # Some addresses carry a key, and httpx puts them in its messages.
                    log.warning("Feed fetch failed (%s): %s", self.address.url, type(e).__name__)
            if time.time() - self.fetched_at > max(MAX_STALE_SECONDS, self.interval * 3):
                return None
            return self.message


_vehicles = _Feed(CITY.feed("vehicles"), REFRESH_SECONDS)
_updates = _Feed(CITY.feed("trip_updates"), REFRESH_SECONDS)
_alerts = _Feed(CITY.feed("alerts"), ALERT_REFRESH_SECONDS)

_parsed: tuple = (None, {})


def feed_ages() -> Dict[str, Optional[int]]:
    """Seconds since each feed was last read; None if it never has been."""
    now = time.time()
    return {
        name: int(now - feed.fetched_at) if feed.fetched_at else None
        for name, feed in (("vehicles", _vehicles), ("trip_updates", _updates), ("alerts", _alerts))
    }


def parse_trip_updates(feed: pb.FeedMessage) -> Dict[str, TripUpdate]:
    # Some predictions are tiny or negative numbers instead of epochs.
    oldest = (feed.header.timestamp or time.time()) - 24 * 3600
    result: Dict[str, TripUpdate] = {}
    for entity in feed.entity:
        if not entity.HasField("trip_update"):
            continue
        tu = entity.trip_update
        stops = []
        for s in tu.stop_time_update:
            when = s.departure.time or s.arrival.time
            stops.append(
                (
                    s.stop_id,
                    int(when) if when > oldest else None,
                    s.schedule_relationship == pb.TripUpdate.StopTimeUpdate.SKIPPED,
                )
            )
        result[tu.trip.trip_id] = TripUpdate(
            tu.trip.trip_id,
            tu.trip.route_id,
            tu.vehicle.id or None,
            tu.trip.schedule_relationship == pb.TripDescriptor.CANCELED,
            tuple(stops),
        )
    return result


async def get_trip_updates() -> Dict[str, TripUpdate]:
    """Current trip updates by trip id. Empty when the feed is unavailable."""
    global _parsed
    feed = await _updates.get()
    if feed is None:
        return {}
    if _parsed[0] is not feed:
        _parsed = (feed, parse_trip_updates(feed))
    return _parsed[1]


def resolve(
    store: GtfsStore, trip: Trip, update: TripUpdate, now: float
) -> Optional[LiveTrip]:
    """
    Line an update up with its trip and work out the time at every stop.

    Updates list the *remaining* stops, so they are matched from the end of
    the trip backwards. Matching by stop id alone breaks on loop routes, which
    visit the same stop twice.
    """
    predicted: Dict[int, int] = {}
    skipped = set()
    first_row = trip.end
    row = trip.end - 1
    for stop_id, when, skip in reversed(update.stops):
        index = store.stop_index.get(stop_id)
        probe = row
        while probe >= trip.start and store.st_stop[probe] != index:
            probe -= 1
        if probe < trip.start:
            continue  # stop not on this trip (detour)
        first_row, row = probe, probe - 1
        if skip:
            skipped.add(probe)
        elif when:
            predicted[probe] = when
    if not predicted:
        return None

    # After midnight the trip may belong to yesterday's service day; pick the
    # day whose schedule sits closest to the prediction.
    anchor = min(predicted)
    best = None
    for day in service_window(now):
        if trip.service_id in store.active_services(day):
            gap = abs(predicted[anchor] - store.day_start(day) - int(store.st_dep[anchor]))
            if gap < 6 * 3600 and (best is None or gap < best[0]):
                best = (gap, day)
    if best is None:
        return None

    base = store.day_start(best[1])
    delay = predicted[anchor] - (base + int(store.st_dep[anchor]))
    times: Dict[int, int] = {}
    running, latest = delay, 0
    for r in range(trip.start, trip.end):
        planned = base + int(store.st_dep[r])
        if r in predicted:
            running = predicted[r] - planned
        latest = max(latest, planned + running)
        times[r] = latest
    return LiveTrip(best[1], first_row, times, frozenset(skipped), delay)


def _plausible(stamp: int, now: float) -> bool:
    return now - 3600 < stamp < now + 300


async def get_vehicle_positions(
    vehicle_type: Optional[str] = None,
    route: Optional[str] = None,
    line: Optional[str] = None,
) -> List[dict]:
    """Live GPS vehicles. No city here publishes these for its trains."""
    feed, updates = await asyncio.gather(_vehicles.get(), get_trip_updates())
    store = get_store()
    if feed is None or store is None:
        return []
    now = time.time()
    wanted = set(store.route_ids(route)) if route else None

    result = []
    for entity in feed.entity:
        if not entity.HasField("vehicle") or not entity.vehicle.HasField("position"):
            continue
        v = entity.vehicle
        lat, lon = v.position.latitude, v.position.longitude
        if not CITY.contains(lat, lon):
            continue  # units report 0,0 before they have a fix

        trip = store.trips.get(v.trip.trip_id)
        update = updates.get(v.trip.trip_id)
        info = store.routes.get(trip.route_id) if trip else None
        if info is None:
            info = store.route(v.trip.route_id or (update.route_id if update else None))
        if info is None:
            continue
        if vehicle_type and info["vehicle_type"] != vehicle_type:
            continue
        if wanted is not None and not (
            info["route_id"] in wanted or info["route_short_name"] == route
        ):
            continue
        if line and line.lower() not in (info["line"] or "").lower():
            continue

        heading = v.position.bearing if v.position.HasField("bearing") else None
        if heading is None and trip:
            spot = store.locate_on_shape(trip.shape_id, lon, lat)
            if spot and spot[1] <= MAX_OFF_SHAPE_M:
                heading = store.point_at(trip.shape_id, spot[0])[1]

        # Per-vehicle timestamps are often garbage (decades old).
        stamp = next(
            (s for s in (v.timestamp, feed.header.timestamp) if _plausible(s, now)),
            int(_vehicles.fetched_at),
        )
        result.append(
            {
                "vehicle_id": v.vehicle.id or entity.id,
                "trip_id": v.trip.trip_id,
                "route_id": info["route_id"].split("-")[0],
                "route_short_name": info["route_short_name"],
                "vehicle_type": info["vehicle_type"],
                "line": info["line"],
                "color": info["color"],
                "headsign": trip.headsign if trip else None,
                "position": {
                    "latitude": round(lat, 6),
                    "longitude": round(lon, 6),
                    "bearing": heading,
                    "speed": v.position.speed if v.position.HasField("speed") else None,
                },
                "timestamp": int(stamp),
            }
        )
    return result


# ----------------------------------------------------------------------
# Service alerts
# ----------------------------------------------------------------------


def _plain_text(markup: str) -> str:
    """The feed ships HTML. Clients render text, so strip it here."""
    text = re.sub(r"(?i)<li[^>]*>", "\n• ", markup)
    text = re.sub(r"(?i)<(br|/p|/ul|/ol|/div|p)[^>]*>", "\n", text)
    text = html.unescape(re.sub(r"<[^>]+>", "", text)).replace("\xa0", " ")
    lines = [" ".join(line.split()) for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def _translated(text: pb.TranslatedString) -> str:
    """In the reader's language if the city wrote it in that, or else in English."""
    versions = {t.language.lower()[:2]: t.text for t in reversed(text.translation)}
    first = next((t.text for t in text.translation), "")
    return versions.get(language.current()) or versions.get("en") or first


def parse_alerts(feed: pb.FeedMessage, now: float, store: Optional[GtfsStore]) -> List[dict]:
    result = []
    for entity in feed.entity:
        a = entity.alert
        periods = [(p.start, p.end or float("inf")) for p in a.active_period]
        if periods and not any(s <= now <= e for s, e in periods):
            continue
        body, title = (_plain_text(_translated(t)) for t in (a.description_text, a.header_text))
        if not (title or body):
            continue
        routes = []
        for informed in a.informed_entity:
            info = store.route(informed.route_id) if store else None
            name = info["route_short_name"] if info else informed.route_id
            if name and name not in routes:
                routes.append(name)
        # Calgary hides it in the markup.
        hidden = re.search(r'data-effect=\\?"([A-Z_]+)', str(a.description_text))
        effect = hidden.group(1) if hidden else pb.Alert.Effect.Name(a.effect)
        if effect in ("UNKNOWN_EFFECT", "OTHER_EFFECT"):
            effect = None
        label = tr(effect.replace("_", " ").capitalize() if effect else "Service notice")
        result.append(
            {
                "id": entity.id,
                "title": title or label,
                "description": body,
                "effect": effect,
                "routes": routes,
                "stops": sorted({i.stop_id for i in a.informed_entity if i.stop_id}),
                "starts_at": int(min(s for s, _ in periods)) or None if periods else None,
                "ends_at": int(max(e for _, e in periods)) if periods and max(e for _, e in periods) < 4e9 else None,
            }
        )
    return result


async def get_alerts() -> Optional[List[dict]]:
    """Active alerts, or None if the feed can't be read (unknown != all clear)."""
    feed = await _alerts.get()
    return None if feed is None else parse_alerts(feed, time.time(), get_store())
