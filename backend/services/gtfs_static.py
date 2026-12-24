"""
Static GTFS schedule store.

Loads the city's published schedule into compact numpy arrays and keeps
it current. Trip ids change with every schedule release, so a stale download
silently breaks everything that joins the realtime feed to the schedule
(headsigns, delays, train positions, route shapes). `ensure_current()` is
called at startup and on a timer to prevent that.

Consumers call `get_store()` and get an immutable snapshot; a refresh builds a
whole new store and swaps the reference, so requests never see half a schedule.
"""

import asyncio
import fcntl
import logging
import math
import os
import re
import time
import zipfile
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Dict, Iterator, List, NamedTuple, Optional, Tuple

import httpx
import numpy as np
import pandas as pd
from config import settings
from services.city import CITY, LOCAL_TZ

log = logging.getLogger("transit.gtfs")

# Kept zipped: Toronto's schedule is over 600 MB unpacked.
ARCHIVE = Path(settings.data_dir) / "schedules" / f"{CITY.id}.zip"

# Only trips running this soon are kept in memory. Schedules cover months.
HORIZON_DAYS = 10

# Re-download a schedule this old even if its calendar still covers today:
# releases are published mid-period and renumber trips.
MAX_AGE_SECONDS = 24 * 3600

BUS_GREEN = "#22c55e"
MAX_COLORS = {
    "orange": "#f97316",
    "purple": "#a855f7",
    "yellow": "#ca8a04",
    "teal": "#14b8a6",
    "green": "#16a34a",
}


class Trip(NamedTuple):
    trip_id: str
    route_id: str
    service_id: str
    headsign: str
    direction_id: int
    shape_id: str
    start: int  # first row in the stop_times arrays
    end: int  # one past the last row


@dataclass
class GtfsStore:
    stops: Dict[str, dict]
    routes: Dict[str, dict]
    trips: Dict[str, Trip]
    trip_list: List[Trip]

    # stop_times, sorted by (trip, sequence). Times are seconds after the
    # service day's start and may exceed 24h.
    st_stop: np.ndarray  # index into stop_ids
    st_arr: np.ndarray
    st_dep: np.ndarray
    st_dist: np.ndarray  # km along the trip's shape
    st_trip: np.ndarray  # index into trip_list

    stop_ids: List[str]
    stop_index: Dict[str, int]
    stop_lat: np.ndarray
    stop_lon: np.ndarray

    shape_pts: np.ndarray  # [lon, lat]
    shape_dist: np.ndarray
    shape_range: Dict[str, Tuple[int, int]]

    calendar: List[tuple]  # (service_id, weekday flags, start, end)
    exceptions: Dict[Tuple[str, date], int]

    loaded_at: float = field(default_factory=time.time)
    # Anything derived from this schedule; dies with it when a new one loads.
    cache: dict = field(default_factory=dict)
    _active: Dict[date, frozenset] = field(default_factory=dict)
    _stop_order: Optional[np.ndarray] = None
    _stop_ptr: Optional[np.ndarray] = None
    _routes_by_stop: Dict[str, List[str]] = field(default_factory=dict)
    _trips_by_route: Dict[str, List[Trip]] = field(default_factory=dict)
    _routes_by_name: Dict[str, List[str]] = field(default_factory=dict)

    @property
    def rail_routes(self) -> List[str]:
        return [r["route_id"] for r in self.routes.values() if r["vehicle_type"] == "CTrain"]

    # ---- service days -------------------------------------------------

    def active_services(self, day: date) -> frozenset:
        cached = self._active.get(day)
        if cached is not None:
            return cached
        result = _services_on(self.calendar, self.exceptions, day)
        self._active[day] = result
        return result

    def covers(self, day: date) -> bool:
        return bool(self.active_services(day))

    @staticmethod
    def day_start(day: date) -> int:
        """Epoch of GTFS 00:00:00: noon minus 12h, which is DST-safe."""
        noon = datetime(day.year, day.month, day.day, 12, tzinfo=LOCAL_TZ)
        return int(noon.timestamp()) - 12 * 3600

    # ---- lookups ------------------------------------------------------

    def rows_for_stop(self, stop_id: str) -> np.ndarray:
        idx = self.stop_index.get(str(stop_id))
        if idx is None:
            return np.empty(0, dtype=np.int64)
        return self._stop_order[self._stop_ptr[idx] : self._stop_ptr[idx + 1]]

    def routes_at_stop(self, stop_id: str) -> List[dict]:
        """Routes serving a stop, one entry per public route name."""
        return [self.routes[r] for r in self._routes_by_stop.get(str(stop_id), [])]

    def trips_on_route(self, route_id: str) -> List[Trip]:
        return self._trips_by_route.get(route_id, [])

    def route_ids(self, name: str) -> List[str]:
        """
        Every route id behind a public name. Each schedule period has its own
        ids ("9-20800", "9-20803"); the realtime feed uses the bare prefix.
        """
        key = str(name).strip()
        if key in self.routes:
            return [key]
        return self._routes_by_name.get(key.upper(), [])

    def route(self, name: Optional[str]) -> Optional[dict]:
        ids = self.route_ids(name) if name else []
        return self.routes[ids[0]] if ids else None

    # ---- geometry -----------------------------------------------------

    def shape(self, shape_id: str) -> Tuple[np.ndarray, np.ndarray]:
        lo, hi = self.shape_range.get(shape_id, (0, 0))
        return self.shape_pts[lo:hi], self.shape_dist[lo:hi]

    def shape_slice(self, shape_id: str, d0: float, d1: float) -> List[List[float]]:
        """The part of a shape between two distances along it."""
        pts, dist = self.shape(shape_id)
        if len(pts) < 2 or d1 <= d0:
            return []
        i, j = np.searchsorted(dist, [d0, d1], side="right")
        middle = [
            p for p, d in zip(pts[i:j].tolist(), dist[i:j].tolist()) if d0 + 0.001 < d < d1 - 0.001
        ]
        return [
            self.point_at(shape_id, d0)[0],
            *middle,
            self.point_at(shape_id, d1)[0],
        ]

    def point_at(self, shape_id: str, d: float) -> Tuple[List[float], float]:
        """([lon, lat], bearing) at distance `d` along a shape."""
        pts, dist = self.shape(shape_id)
        x = float(np.interp(d, dist, pts[:, 0]))
        y = float(np.interp(d, dist, pts[:, 1]))
        # Look a few metres either side so duplicate points don't give 0°.
        span = 0.02  # km
        ax, bx = np.interp([d - span, d + span], dist, pts[:, 0])
        ay, by = np.interp([d - span, d + span], dist, pts[:, 1])
        return [round(x, 6), round(y, 6)], bearing(ax, ay, bx, by)

    def locate_on_shape(
        self, shape_id: str, lon: float, lat: float
    ) -> Optional[Tuple[float, float]]:
        """(distance along shape, metres off it) for a GPS fix."""
        pts, dist = self.shape(shape_id)
        if len(pts) < 2:
            return None
        kx, ky = 111_320 * math.cos(math.radians(lat)), 111_320
        p = (pts - (lon, lat)) * (kx, ky)
        a, ab = p[:-1], np.diff(p, axis=0)
        denom = np.maximum((ab**2).sum(axis=1), 1e-9)
        t = np.clip(-(a * ab).sum(axis=1) / denom, 0, 1)
        off = np.hypot(*(a + ab * t[:, None]).T)
        i = int(off.argmin())
        along = dist[i] + (dist[i + 1] - dist[i]) * t[i]
        return float(along), float(off[i])


# ----------------------------------------------------------------------
# Small shared helpers
# ----------------------------------------------------------------------


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (
        math.sin((p2 - p1) / 2) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    )
    return 2 * 6_371_000 * math.asin(min(1.0, math.sqrt(a)))


def bearing(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    """Compass bearing (0 = north, clockwise) over a short distance."""
    dx = (lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2))
    return round(math.degrees(math.atan2(dx, lat2 - lat1)) % 360, 1)


_KEEP_UPPER = {
    "NW", "NE", "SW", "SE", "NB", "SB", "EB", "WB", "N", "S", "E", "W", "MAX", "BRT", "HS", "LRT",
    "SAIT", "NAIT", "RAH", "UBC", "TWU", "YVR", "VCC", "TMU", "UQAM", "OACI", "DL",
}
_KEEP_LOWER = {"via", "of", "and", "at", "de", "du", "des", "la", "le", "et"}


def _from_capitals(text: str) -> str:
    """'JEANNE D'ARC / 14TH' -> 'Jeanne d'Arc / 14th'."""

    def word(m: "re.Match") -> str:
        w = m.group(0)
        upper = w.upper()
        if upper in _KEEP_UPPER:
            return upper
        if m.start() and (
            w.lower() in _KEEP_LOWER
            or (text[m.start() - 1].isdigit() and upper in ("ST", "ND", "RD", "TH"))
        ):
            return w.lower()
        if upper == "STN":
            return "Station"
        if upper == "UOTTAWA":
            return "uOttawa"
        if upper.startswith("MC") and len(w) > 3:
            return "Mc" + w[2:].capitalize()
        if re.match(r"[DLO]'\w", upper):
            return w[:2] + w[2:].capitalize()  # "L'Église", "O'Connor"
        return w.capitalize()

    return re.sub(r"[^\W\d_']+(?:'[^\W\d_]+)*", word, text)


def tidy_headsign(raw: str, route: str = "") -> str:
    """'FISH CREEK-LACOMBE STN' -> 'Fish Creek-Lacombe Station'."""
    text = " ".join(str(raw or "").split())
    if not text or text.lower() == "nan":
        return ""
    text = text.split(" ~ ")[0]  # Ottawa's say everything in both languages
    text = re.sub(r"\s*-\s*Zone \w$", "", text)  # Montréal's fare zones
    # The route is always shown beside it, so don't say it twice.
    if route and text.lower().startswith(f"{route.lower()} "):
        text = text[len(route) + 1 :]  # "718 Century Park"
    text = re.sub(r"(?i)^.{2,60}?(?: towards | Line To | Train To )(?=\w)", "", text)
    text = re.sub(r"^(?:.*/)?[Tt]o (?=\w)", "", text)  # "Granville/To Marpole Loop"
    if text != text.upper():
        text = re.sub(r"\b(Nait|Rah)\b", lambda m: m.group().upper(), text)
        return re.sub(r"(?<= )Via\b", "via", text).replace("'T ", "'t ")
    # "MAX ORANGE SADDLETOWNE" -> "Saddletowne".
    return _from_capitals(re.sub(r"^MAX \w+\s+(?=\w)", "", text))


def tidy_stop_name(raw: str) -> str:
    text = " ".join(str(raw or "").split())
    text = re.sub(r"\bStaion\b", "Station", text)  # Calgary's own typo
    text = re.sub(r"\s*\(Free Fare Zone\)", "", text, flags=re.I).strip()
    if text == text.upper() and len(text) > 5:  # not "TMU"
        text = _from_capitals(text)
    return text


def _route_record(route_id: str, short: str, long: str, route_type: int) -> dict:
    line, color, category, kind = None, BUS_GREEN, "REGULAR", "Bus"
    short = re.sub(r"^0+(?=\d)", "", short)  # "008" is on the bus as "8"
    rail = CITY.line_of(route_id, short, long) if route_type in (0, 1, 2) else None
    if rail:
        # "CTrain" is what the apps call any train, whatever the city calls its own.
        kind, category, line, color = "CTrain", "LRT", rail.name, rail.color
    elif route_type == 0:
        category = "STREETCAR"
    else:
        m = re.match(r"MAX (\w+)", long)
        if m:
            category, line = "BRT", f"MAX {m.group(1).capitalize()}"
            color = MAX_COLORS.get(m.group(1).lower(), BUS_GREEN)
        elif long.upper().startswith("BRT"):
            category = "BRT"
    return {
        "route_id": route_id,
        "route_short_name": short,
        "route_long_name": long,
        "route_type": route_type,
        "vehicle_type": kind,
        "line": line,
        "line_label": rail.label if rail else line,
        "color": color,
        "category": category,
    }


def _to_seconds(col: pd.Series) -> np.ndarray:
    """'25:36:00' -> 92160. Parses each distinct time once."""
    codes, times = pd.factorize(col)
    parsed = np.array(
        [int(h) * 3600 + int(m) * 60 + int(s) for h, m, s in (t.split(":") for t in times)],
        dtype=np.int32,
    )
    return parsed[codes]


# ----------------------------------------------------------------------
# Loading
# ----------------------------------------------------------------------


class _Source:
    """The files of a schedule, in a folder or still zipped."""

    def __init__(self, path: Path):
        self.path = path
        self.zip = None if path.is_dir() else zipfile.ZipFile(path)
        self.names = (
            {Path(n).name: n for n in self.zip.namelist()} if self.zip
            else {p.name: p.name for p in path.iterdir()}
        )

    def __contains__(self, name: str) -> bool:
        return name in self.names

    def read(self, name: str, cols: Optional[List[str]] = None, **options):
        """As text unless told otherwise: ids can look like numbers."""
        source = self.zip.open(self.names[name]) if self.zip else self.path / name
        return pd.read_csv(
            source, usecols=(lambda c: c.strip() in cols) if cols else None,
            encoding="utf-8-sig", skipinitialspace=True, **{"dtype": str, **options},
        )


def _read_calendar(source: _Source):
    calendar, exceptions = [], {}
    if "calendar.txt" in source:
        days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        for r in source.read("calendar.txt").to_dict("records"):
            calendar.append(
                (r["service_id"], tuple(r[d] == "1" for d in days),
                 _parse_date(r["start_date"]), _parse_date(r["end_date"]))
            )
    if "calendar_dates.txt" in source:
        for r in source.read("calendar_dates.txt").to_dict("records"):
            exceptions[(r["service_id"], _parse_date(r["date"]))] = int(r["exception_type"])
    return calendar, exceptions


def _services_on(calendar, exceptions, day: date) -> frozenset:
    active = {s for s, days, start, end in calendar if start <= day <= end and days[day.weekday()]}
    for (sid, when), kind in exceptions.items():
        if when == day:
            (active.add if kind == 1 else active.discard)(sid)
    return frozenset(active)


def _read_stop_times(source: _Source, trip_no: Dict[str, int], stop_index: Dict[str, int]):
    """
    The wanted trips' stop times as (trip, stop, arrival, departure), in
    travel order. Read in pieces: the whole file can be ten times the
    memory of what is kept.
    """
    parts = []
    pieces = source.read(
        "stop_times.txt",
        ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence",
         "pickup_type", "drop_off_type"],
        dtype={"trip_id": str, "arrival_time": str, "departure_time": str, "stop_id": str,
               "stop_sequence": np.int32, "pickup_type": str, "drop_off_type": str},
        chunksize=400_000,
    )
    for piece in pieces:
        trip = piece["trip_id"].map(trip_no)
        keep = trip.notna() & piece["arrival_time"].notna() & piece["departure_time"].notna()
        if "pickup_type" in piece and "drop_off_type" in piece:
            # Garages and turning tracks, where nobody gets on or off.
            keep &= ~((piece["pickup_type"] == "1") & (piece["drop_off_type"] == "1"))
        piece = piece[keep]
        if piece.empty:
            continue
        parts.append((
            trip[keep].to_numpy(np.int32),
            piece["stop_id"].map(stop_index).fillna(-1).to_numpy(np.int32),
            _to_seconds(piece["arrival_time"]), _to_seconds(piece["departure_time"]),
            piece["stop_sequence"].to_numpy(),
        ))
    if not parts:
        return None
    trip, stop, arrive, depart, sequence = (np.concatenate(c) for c in zip(*parts))
    del parts
    order = np.lexsort((sequence, trip))
    return trip[order], stop[order], arrive[order], depart[order]


def _read_shapes(source: _Source, wanted: set):
    """Points, distance along in km, and each shape's rows."""
    sh = source.read(
        "shapes.txt",
        ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
        dtype={"shape_id": str, "shape_pt_lat": float, "shape_pt_lon": float,
               "shape_pt_sequence": np.int64},
    )
    sh = sh[sh["shape_id"].isin(wanted)].sort_values(
        ["shape_id", "shape_pt_sequence"], kind="stable"
    )
    ids = sh["shape_id"].to_numpy()
    points = sh[["shape_pt_lon", "shape_pt_lat"]].to_numpy(float)
    if not len(points):
        return points, np.empty(0), {}
    cuts = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1], True])
    # Measured here rather than read. Some cities leave it out, and others'
    # figures put stops hundreds of metres from where they are.
    lat = np.radians(points[:, 1])
    dx = np.diff(np.radians(points[:, 0])) * np.cos((lat[1:] + lat[:-1]) / 2)
    along = np.r_[0.0, np.cumsum(np.hypot(dx, np.diff(lat)) * 6371.0)]
    ranges = {}
    for a, b in zip(cuts[:-1].tolist(), cuts[1:].tolist()):
        along[a:b] -= along[a]
        ranges[ids[a]] = (a, b)
    return points, along, ranges


def _place_stops(points: np.ndarray, along: np.ndarray, stops: np.ndarray) -> np.ndarray:
    """
    Distance along a shape of each stop of a trip, in order. A shape can pass
    a stop twice, so each takes the first good spot after the one before it.
    """
    result = np.zeros(len(stops), np.float32)
    if len(points) < 2:
        return result
    scale = (111.32 * math.cos(math.radians(points[0, 1])), 110.57)
    line = points * scale
    step = np.diff(line, axis=0)
    length = np.maximum((step**2).sum(axis=1), 1e-12)
    span = np.diff(along)
    reached = 0.0
    for i, p in enumerate(stops * scale):
        t = np.clip(((p - line[:-1]) * step).sum(axis=1) / length, 0, 1)
        where = along[:-1] + span * t
        off = np.hypot(*(line[:-1] + step * t[:, None] - p).T)
        off[where < reached - 1e-6] = np.inf
        near = off.min()
        if np.isfinite(near):
            # The first stretch about as near as any; then its nearest point.
            first = int(np.argmax(off <= near + 0.03))
            last = first
            while last + 1 < len(off) and off[last + 1] <= off[last]:
                last += 1
            reached = float(where[last])
        result[i] = reached
    return result


def _distances(trips: List[Trip], st_stop, stop_xy, points, along, ranges) -> np.ndarray:
    """How far along its shape each stop time is, in km."""
    result = np.zeros(len(st_stop), np.float32)
    known: Dict[tuple, np.ndarray] = {}
    for t in trips:
        if t.shape_id not in ranges:
            continue
        a, b = ranges[t.shape_id]
        key = (t.shape_id, st_stop[t.start : t.end].tobytes())
        if key not in known:
            known[key] = _place_stops(
                points[a:b], along[a:b], stop_xy[st_stop[t.start : t.end]]
            )
        result[t.start : t.end] = known[key]
    return result


def load_store(path: Path, around: Optional[date] = None) -> GtfsStore:
    """Read a schedule. With `around`, only trips running about then."""
    started = time.time()
    source = _Source(path)

    sdf = source.read(
        "stops.txt", ["stop_id", "stop_code", "stop_name", "stop_lat", "stop_lon", "parent_station"]
    ).dropna(subset=["stop_id", "stop_lat", "stop_lon"])
    for column in ("stop_code", "parent_station"):
        if column not in sdf:
            sdf[column] = None
    stops: Dict[str, dict] = {}
    for sid, code, name, lat, lon, parent in sdf[
        ["stop_id", "stop_code", "stop_name", "stop_lat", "stop_lon", "parent_station"]
    ].itertuples(index=False):
        stops[sid] = {
            "stop_id": sid,
            "stop_code": code if isinstance(code, str) else sid,
            "stop_name": tidy_stop_name(name),
            "stop_lat": float(lat),
            "stop_lon": float(lon),
            "parent": parent if isinstance(parent, str) else None,
        }
    stop_ids = list(stops)
    stop_index = {s: i for i, s in enumerate(stop_ids)}

    routes: Dict[str, dict] = {}
    rdf = source.read("routes.txt", ["route_id", "route_short_name", "route_long_name", "route_type"])
    for rid, short, long, kind in rdf[
        ["route_id", "route_short_name", "route_long_name", "route_type"]
    ].itertuples(index=False):
        long = long if isinstance(long, str) else ""
        routes[rid] = _route_record(rid, short if isinstance(short, str) else long or rid, long, int(kind))

    calendar, exceptions = _read_calendar(source)
    tdf = source.read(
        "trips.txt", ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id", "shape_id"]
    )
    tdf = tdf[tdf["route_id"].isin(routes)]
    if around:
        near = set().union(*(
            _services_on(calendar, exceptions, around + timedelta(days=n))
            for n in range(-1, HORIZON_DAYS)
        ))
        tdf = tdf[tdf["service_id"].isin(near)]

    trip_ids = tdf["trip_id"].tolist()
    times = _read_stop_times(source, {t: i for i, t in enumerate(trip_ids)}, stop_index)
    if times is None:
        # Never swap a working schedule for one that says nothing is running.
        raise ValueError("No trip in trips.txt matches stop_times.txt")
    trip_no, st_stop, st_arr, st_dep = times
    bounds = np.searchsorted(trip_no, np.arange(len(trip_ids) + 1)).tolist()

    trip_list: List[Trip] = []
    signs: Dict[tuple, str] = {}
    trips_by_route: Dict[str, List[Trip]] = {}
    for i, (rid, svc, tid, sign, direction, shp) in enumerate(tdf[
        ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id", "shape_id"]
    ].itertuples(index=False)):
        if bounds[i] == bounds[i + 1]:
            continue
        if (rid, sign) not in signs:
            signs[rid, sign] = tidy_headsign(sign, routes[rid]["route_short_name"])
        trip = Trip(
            tid, rid, svc, signs[rid, sign], int(direction) if direction in ("0", "1") else 0,
            shp if isinstance(shp, str) else "", bounds[i], bounds[i + 1],
        )
        trip_list.append(trip)
        trips_by_route.setdefault(rid, []).append(trip)
    st_trip = np.empty(len(st_stop), np.int32)
    for i, t in enumerate(trip_list):
        st_trip[t.start : t.end] = i

    points, along, ranges = _read_shapes(source, {t.shape_id for t in trip_list})
    stop_lat = np.array([s["stop_lat"] for s in stops.values()])
    stop_lon = np.array([s["stop_lon"] for s in stops.values()])
    store = GtfsStore(
        stops=stops, routes=routes, trips={t.trip_id: t for t in trip_list}, trip_list=trip_list,
        st_stop=st_stop, st_arr=st_arr, st_dep=st_dep, st_trip=st_trip,
        st_dist=_distances(
            trip_list, st_stop, np.column_stack([stop_lon, stop_lat]), points, along, ranges
        ),
        stop_ids=stop_ids, stop_index=stop_index, stop_lat=stop_lat, stop_lon=stop_lon,
        shape_pts=points, shape_dist=along, shape_range=ranges,
        calendar=calendar, exceptions=exceptions,
    )
    store._trips_by_route = trips_by_route
    _build_indexes(store)
    log.info(
        "Schedule loaded in %.1fs: %d stops, %d routes, %d trips",
        time.time() - started, len(stops), len(routes), len(trip_list),
    )
    return store


def _parse_date(text: str) -> date:
    return datetime.strptime(text.strip(), "%Y%m%d").date()


def _build_indexes(store: GtfsStore) -> None:
    n = len(store.stop_ids)
    # Rows whose stop or trip is unknown sort to the end and are never addressed.
    keys = np.where((store.st_stop < 0) | (store.st_trip < 0), n, store.st_stop)
    store._stop_order = np.argsort(keys, kind="stable").astype(np.int32)
    store._stop_ptr = np.searchsorted(keys[store._stop_order], np.arange(n + 1))

    today = datetime.now(LOCAL_TZ).date()
    running = store.active_services(today)
    live = {t.route_id for t in store.trip_list if t.service_id in running}

    # Routes running today first, so a public name resolves to the right period.
    by_name: Dict[str, List[str]] = {}
    for rid in sorted(store.routes, key=lambda r: (r not in live, r)):
        r = store.routes[rid]
        names = {rid.split("-")[0], r["route_short_name"]}
        if r["line"]:
            names |= {r["line"], r["line_label"]}  # "MAX Orange", "Red", "Red Line"
        for key in {n.upper() for n in names}:
            by_name.setdefault(key, []).append(rid)
    store._routes_by_name = by_name

    route_ids = list(store.routes)
    route_no = {r: i for i, r in enumerate(route_ids)}
    trip_route = np.array([route_no[t.route_id] for t in store.trip_list], np.int64)
    ok = (store.st_stop >= 0) & (store.st_trip >= 0)
    pairs = np.unique(
        store.st_stop[ok].astype(np.int64) * len(route_ids) + trip_route[store.st_trip[ok]]
    )
    served: Dict[str, Dict[str, str]] = {}
    for stop, rno in zip((pairs // len(route_ids)).tolist(), (pairs % len(route_ids)).tolist()):
        rid = route_ids[rno]
        names = served.setdefault(store.stop_ids[stop], {})
        short = store.routes[rid]["route_short_name"]
        if short not in names or rid in live:
            names[short] = rid

    def rank(rid: str):
        r = store.routes[rid]
        short = r["route_short_name"]
        return (r["vehicle_type"] != "CTrain", not short.isdigit(), short.zfill(5))

    store._routes_by_stop = {s: sorted(m.values(), key=rank) for s, m in served.items()}


# ----------------------------------------------------------------------
# Keeping it current
# ----------------------------------------------------------------------

_store: Optional[GtfsStore] = None
_refresh_lock = asyncio.Lock()


def get_store() -> Optional[GtfsStore]:
    return _store


def is_loaded() -> bool:
    return _store is not None


def set_store(store: Optional[GtfsStore]) -> None:
    global _store
    _store = store


def _age_seconds() -> float:
    try:
        return time.time() - ARCHIVE.stat().st_mtime
    except OSError:
        return math.inf


def _read_archive(path: Path) -> GtfsStore:
    return load_store(path, datetime.now(LOCAL_TZ).date())


@contextmanager
def _one_at_a_time() -> Iterator[None]:
    """Reading takes far more memory than keeping, so cities take turns."""
    ARCHIVE.parent.mkdir(parents=True, exist_ok=True)
    with (ARCHIVE.parent / ".loading").open("w") as turn:
        fcntl.flock(turn, fcntl.LOCK_EX)
        yield


async def _download() -> GtfsStore:
    """Fetch and *load* a new schedule before replacing the old one."""
    log.info("Downloading the current schedule")
    fresh = ARCHIVE.with_suffix(".new")
    fresh.parent.mkdir(parents=True, exist_ok=True)
    try:
        async with httpx.AsyncClient(timeout=120, follow_redirects=True) as client:
            # Montréal's and Toronto's servers refuse unfamiliar clients.
            headers = {"User-Agent": "Mozilla/5.0 (compatible; transit-map)"}
            async with client.stream("GET", CITY.feeds["schedule"], headers=headers) as response:
                response.raise_for_status()
                with fresh.open("wb") as f:
                    async for chunk in response.aiter_bytes():
                        f.write(chunk)

        def read() -> GtfsStore:
            with _one_at_a_time():
                store = _read_archive(fresh)
            os.replace(fresh, ARCHIVE)
            return store

        return await asyncio.to_thread(read)
    finally:
        fresh.unlink(missing_ok=True)


def _load_archive() -> GtfsStore:
    with _one_at_a_time():
        return _read_archive(ARCHIVE)


async def ensure_current() -> None:
    """Serve what's on disk immediately, then replace it if it is out of date."""
    async with _refresh_lock:
        if _store is None and ARCHIVE.exists():
            try:
                set_store(await asyncio.to_thread(_load_archive))
            except Exception:
                log.exception("Could not load the schedule on disk")

        today = datetime.now(LOCAL_TZ).date()
        usable = _store is not None and _store.covers(today)
        if usable and _age_seconds() < MAX_AGE_SECONDS:
            return
        try:
            set_store(await _download())
        except Exception:
            # Keep whatever we have; the timer will try again.
            log.exception("Schedule refresh failed")
            if _store and time.time() - _store.loaded_at > MAX_AGE_SECONDS:
                # What's in memory only reaches HORIZON_DAYS from when it was read.
                set_store(await asyncio.to_thread(_load_archive))


async def keep_current(ok_interval: float = 3600, retry_interval: float = 120) -> None:
    """Background task: check hourly, or every couple of minutes while broken."""
    while True:
        await ensure_current()
        today = datetime.now(LOCAL_TZ).date()
        healthy = _store is not None and _store.covers(today)
        await asyncio.sleep(ok_interval if healthy else retry_interval)


def service_window(now: float) -> List[date]:
    """Service days that can have vehicles on the road at `now`."""
    today = datetime.fromtimestamp(now, LOCAL_TZ).date()
    return [today - timedelta(days=1), today]
