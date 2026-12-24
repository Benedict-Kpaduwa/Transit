"""
Static GTFS schedule store.

Loads Calgary Transit's published schedule into compact numpy arrays and keeps
it current. Trip ids change with every schedule release, so a stale download
silently breaks everything that joins the realtime feed to the schedule
(headsigns, delays, train positions, route shapes). `ensure_current()` is
called at startup and on a timer to prevent that.

Consumers call `get_store()` and get an immutable snapshot; a refresh builds a
whole new store and swaps the reference, so requests never see half a schedule.
"""

import asyncio
import logging
import math
import re
import shutil
import tempfile
import time
import zipfile
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional, Tuple
from zoneinfo import ZoneInfo

import httpx
import numpy as np
import pandas as pd

log = logging.getLogger("transit.gtfs")

STATIC_GTFS_URL = (
    "https://data.calgary.ca/download/npk7-z3bj/application%2Fx-zip-compressed"
)
BACKEND_DIR = Path(__file__).resolve().parent.parent
GTFS_DATA_DIR = BACKEND_DIR / "gtfs_data"

# Every schedule time is Calgary wall-clock time; servers usually run in UTC.
CALGARY_TZ = ZoneInfo("America/Edmonton")

REQUIRED_FILES = ("stops.txt", "routes.txt", "trips.txt", "stop_times.txt", "shapes.txt")
CALENDAR_FILES = ("calendar.txt", "calendar_dates.txt")

# Re-download a schedule this old even if its calendar still covers today:
# releases are published mid-period and renumber trips.
MAX_AGE_SECONDS = 24 * 3600

RED = "#DC143C"
BLUE = "#0088FF"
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
    st_dist: np.ndarray  # shape_dist_traveled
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

    # ---- service days -------------------------------------------------

    def active_services(self, day: date) -> frozenset:
        cached = self._active.get(day)
        if cached is not None:
            return cached
        active = {
            sid
            for sid, days, start, end in self.calendar
            if start <= day <= end and days[day.weekday()]
        }
        for (sid, when), kind in self.exceptions.items():
            if when == day:
                (active.add if kind == 1 else active.discard)(sid)
        result = frozenset(active)
        self._active[day] = result
        return result

    def covers(self, day: date) -> bool:
        return bool(self.active_services(day))

    @staticmethod
    def day_start(day: date) -> int:
        """Epoch of GTFS 00:00:00: noon minus 12h, which is DST-safe."""
        noon = datetime(day.year, day.month, day.day, 12, tzinfo=CALGARY_TZ)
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
        alias = {"red": "201", "red line": "201", "blue": "202", "blue line": "202"}
        key = alias.get(key.lower(), key)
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
            p for p, d in zip(pts[i:j].tolist(), dist[i:j].tolist()) if d0 < d < d1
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


_KEEP_UPPER = {"NW", "NE", "SW", "SE", "MAX", "BRT", "SAIT", "EB", "WB", "NB", "SB", "HS", "N", "S", "E", "W"}


def tidy_headsign(raw: str) -> str:
    """'FISH CREEK-LACOMBE STN' -> 'Fish Creek-Lacombe Station'."""
    text = " ".join(str(raw or "").split())
    if not text or text.lower() == "nan":
        return ""

    def word(m: "re.Match") -> str:
        w = m.group(0)
        if w.upper() in _KEEP_UPPER:
            return w.upper()
        if w.upper() == "STN":
            return "Station"
        if w.upper().startswith("MC") and len(w) > 3:
            return "Mc" + w[2:].capitalize()
        return w.capitalize()

    # The route is always shown beside it: "MAX ORANGE SADDLETOWNE" -> "Saddletowne".
    text = re.sub(r"(?i)^MAX \w+\s+(?=\w)", "", text)
    return re.sub(r"[A-Za-z']+", word, text)


def tidy_stop_name(raw: str) -> str:
    text = " ".join(str(raw or "").split())
    text = re.sub(r"\bStaion\b", "Station", text)  # the feed's own typo
    return re.sub(r"\s*\(Free Fare Zone\)", "", text, flags=re.I).strip()


def _route_record(route_id: str, short: str, long: str, route_type: int) -> dict:
    prefix = route_id.split("-")[0]
    line, color, category, kind = None, BUS_GREEN, "REGULAR", "Bus"
    if route_type == 0:
        kind, category = "CTrain", "LRT"
        line, color = ("Red", RED) if prefix == "201" else ("Blue", BLUE)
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
        "color": color,
        "category": category,
    }


def _to_seconds(col: pd.Series) -> np.ndarray:
    """'25:36:00' -> 92160. Parses each distinct time once."""
    parsed = np.array(
        [
            int(h) * 3600 + int(m) * 60 + int(s)
            for h, m, s in (c.split(":") for c in col.cat.categories)
        ],
        dtype=np.int32,
    )
    return parsed[col.cat.codes.to_numpy()]


# ----------------------------------------------------------------------
# Loading
# ----------------------------------------------------------------------


def load_store(directory: Path = GTFS_DATA_DIR) -> GtfsStore:
    started = time.time()

    def read(name: str, cols: List[str], dtype=str) -> pd.DataFrame:
        return pd.read_csv(
            directory / name, usecols=lambda c: c in cols, dtype=dtype,
            encoding="utf-8-sig", skipinitialspace=True,
        )

    # Stops
    sdf = read("stops.txt", ["stop_id", "stop_code", "stop_name", "stop_lat", "stop_lon"])
    sdf = sdf.dropna(subset=["stop_id", "stop_lat", "stop_lon"])
    stops: Dict[str, dict] = {}
    for sid, code, name, lat, lon in sdf[
        ["stop_id", "stop_code", "stop_name", "stop_lat", "stop_lon"]
    ].itertuples(index=False):
        stops[sid] = {
            "stop_id": sid,
            "stop_code": code if isinstance(code, str) else sid,
            "stop_name": tidy_stop_name(name),
            "stop_lat": float(lat),
            "stop_lon": float(lon),
        }
    stop_ids = list(stops)
    stop_index = {s: i for i, s in enumerate(stop_ids)}

    # Routes
    routes: Dict[str, dict] = {}
    rdf = read("routes.txt", ["route_id", "route_short_name", "route_long_name", "route_type"])
    for rid, short, long, kind in rdf[
        ["route_id", "route_short_name", "route_long_name", "route_type"]
    ].itertuples(index=False):
        routes[rid] = _route_record(
            rid,
            short if isinstance(short, str) else rid,
            long if isinstance(long, str) else "",
            int(kind),
        )

    # Stop times, sorted by trip then sequence
    st = read(
        "stop_times.txt",
        ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence", "shape_dist_traveled"],
        {
            "trip_id": "category", "arrival_time": "category", "departure_time": "category",
            "stop_id": "category", "stop_sequence": np.int32, "shape_dist_traveled": np.float32,
        },
    )
    st = st.dropna(subset=["arrival_time", "departure_time"])
    trip_cats = st["trip_id"].cat.categories
    trip_codes = st["trip_id"].cat.codes.to_numpy(np.int32)
    order = np.lexsort((st["stop_sequence"].to_numpy(), trip_codes))
    trip_codes = trip_codes[order]
    stop_map = np.array([stop_index.get(s, -1) for s in st["stop_id"].cat.categories], np.int32)
    st_stop = stop_map[st["stop_id"].cat.codes.to_numpy()][order]
    st_arr = _to_seconds(st["arrival_time"])[order]
    st_dep = _to_seconds(st["departure_time"])[order]
    st_dist = (
        st["shape_dist_traveled"].fillna(0).to_numpy(np.float32)[order]
        if "shape_dist_traveled" in st
        else np.zeros(len(st), np.float32)
    )
    del st, order
    bounds = np.searchsorted(trip_codes, np.arange(len(trip_cats) + 1))
    rows = {t: (int(bounds[i]), int(bounds[i + 1])) for i, t in enumerate(trip_cats)}

    # Trips
    trips: Dict[str, Trip] = {}
    signs: Dict[str, str] = {}
    trips_by_route: Dict[str, List[Trip]] = {}
    tdf = read("trips.txt", ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id", "shape_id"])
    for rid, svc, tid, sign, direction, shp in tdf[
        ["route_id", "service_id", "trip_id", "trip_headsign", "direction_id", "shape_id"]
    ].itertuples(index=False):
        if tid not in rows or rid not in routes:
            continue
        if sign not in signs:
            signs[sign] = tidy_headsign(sign)
        trip = Trip(
            tid, rid, svc, signs[sign], int(direction) if direction in ("0", "1") else 0,
            shp if isinstance(shp, str) else "", *rows[tid],
        )
        trips[tid] = trip
        trips_by_route.setdefault(rid, []).append(trip)
    if not trips:
        # Never swap a working schedule for one that says nothing is running.
        raise ValueError("No trip in trips.txt matches stop_times.txt")
    trip_list = list(trips.values())
    st_trip = np.full(len(st_stop), -1, np.int32)
    for i, t in enumerate(trip_list):
        st_trip[t.start : t.end] = i

    # Shapes
    sh = read(
        "shapes.txt",
        ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence", "shape_dist_traveled"],
        {"shape_id": str, "shape_pt_lat": float, "shape_pt_lon": float,
         "shape_pt_sequence": np.int64, "shape_dist_traveled": float},
    ).sort_values(["shape_id", "shape_pt_sequence"], kind="stable")
    ids = sh["shape_id"].to_numpy()
    cuts = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1], True])
    shape_range = {ids[a]: (int(a), int(b)) for a, b in zip(cuts[:-1], cuts[1:])}

    # Calendar
    calendar, exceptions = [], {}
    if (directory / "calendar.txt").exists():
        days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        for r in pd.read_csv(directory / "calendar.txt", dtype=str, encoding="utf-8-sig").to_dict("records"):
            calendar.append(
                (r["service_id"], tuple(r[d] == "1" for d in days),
                 _parse_date(r["start_date"]), _parse_date(r["end_date"]))
            )
    if (directory / "calendar_dates.txt").exists():
        for r in pd.read_csv(directory / "calendar_dates.txt", dtype=str, encoding="utf-8-sig").to_dict("records"):
            exceptions[(r["service_id"], _parse_date(r["date"]))] = int(r["exception_type"])

    store = GtfsStore(
        stops=stops, routes=routes, trips=trips, trip_list=trip_list,
        st_stop=st_stop, st_arr=st_arr, st_dep=st_dep, st_dist=st_dist, st_trip=st_trip,
        stop_ids=stop_ids, stop_index=stop_index,
        stop_lat=np.array([s["stop_lat"] for s in stops.values()]),
        stop_lon=np.array([s["stop_lon"] for s in stops.values()]),
        shape_pts=sh[["shape_pt_lon", "shape_pt_lat"]].to_numpy(),
        shape_dist=sh["shape_dist_traveled"].fillna(0).to_numpy(),
        shape_range=shape_range, calendar=calendar, exceptions=exceptions,
    )
    store._trips_by_route = trips_by_route
    _build_indexes(store)
    log.info(
        "GTFS loaded in %.1fs: %d stops, %d routes, %d trips",
        time.time() - started, len(stops), len(routes), len(trips),
    )
    return store


def _parse_date(text: str) -> date:
    return datetime.strptime(text.strip(), "%Y%m%d").date()


def _build_indexes(store: GtfsStore) -> None:
    n = len(store.stop_ids)
    # Rows whose stop or trip is unknown sort to the end and are never addressed.
    keys = np.where((store.st_stop < 0) | (store.st_trip < 0), n, store.st_stop)
    store._stop_order = np.argsort(keys, kind="stable")
    store._stop_ptr = np.searchsorted(keys[store._stop_order], np.arange(n + 1))

    today = datetime.now(CALGARY_TZ).date()
    running = store.active_services(today)
    live = {t.route_id for t in store.trip_list if t.service_id in running}

    # Routes running today first, so a public name resolves to the right period.
    by_name: Dict[str, List[str]] = {}
    for rid in sorted(store.routes, key=lambda r: (r not in live, r)):
        r = store.routes[rid]
        names = {rid.split("-")[0], r["route_short_name"]}
        if r["category"] == "BRT" and r["line"]:
            names.add(r["line"])  # "MAX Orange"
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
        # Written by us after each download; unzip preserves feed mtimes.
        return time.time() - (GTFS_DATA_DIR / ".downloaded").stat().st_mtime
    except OSError:
        return math.inf


def _have_files(directory: Path) -> bool:
    return all((directory / f).exists() for f in REQUIRED_FILES) and any(
        (directory / f).exists() for f in CALENDAR_FILES
    )


async def _download() -> GtfsStore:
    """Fetch, unpack and *load* a new schedule before replacing the old one."""
    log.info("Downloading the current GTFS schedule")
    work = Path(tempfile.mkdtemp(prefix=".gtfs-", dir=BACKEND_DIR))
    try:
        archive = work / "gtfs.zip"
        async with httpx.AsyncClient(timeout=120, follow_redirects=True) as client:
            async with client.stream("GET", STATIC_GTFS_URL) as response:
                response.raise_for_status()
                with archive.open("wb") as f:
                    async for chunk in response.aiter_bytes():
                        f.write(chunk)

        fresh = work / "data"
        fresh.mkdir()

        def unpack() -> GtfsStore:
            wanted = set(REQUIRED_FILES + CALENDAR_FILES + ("agency.txt",))
            with zipfile.ZipFile(archive) as z:
                for info in z.infolist():
                    name = Path(info.filename).name
                    if name in wanted:
                        with z.open(info) as src, (fresh / name).open("wb") as dst:
                            shutil.copyfileobj(src, dst)
            if not _have_files(fresh):
                raise ValueError("GTFS archive is missing required files")
            store = load_store(fresh)
            (fresh / ".downloaded").touch()
            if GTFS_DATA_DIR.exists():
                GTFS_DATA_DIR.rename(work / "old")
            fresh.rename(GTFS_DATA_DIR)
            return store

        return await asyncio.to_thread(unpack)
    finally:
        shutil.rmtree(work, ignore_errors=True)


async def ensure_current() -> None:
    """Serve what's on disk immediately, then replace it if it is out of date."""
    async with _refresh_lock:
        if _store is None and _have_files(GTFS_DATA_DIR):
            try:
                set_store(await asyncio.to_thread(load_store))
            except Exception:
                log.exception("Could not load the GTFS files on disk")

        today = datetime.now(CALGARY_TZ).date()
        usable = _store is not None and _store.covers(today)
        if usable and _age_seconds() < MAX_AGE_SECONDS:
            return
        try:
            set_store(await _download())
        except Exception:
            # Keep whatever we have; the timer will try again.
            log.exception("GTFS refresh failed")


async def keep_current(ok_interval: float = 3600, retry_interval: float = 120) -> None:
    """Background task: check hourly, or every couple of minutes while broken."""
    while True:
        await ensure_current()
        today = datetime.now(CALGARY_TZ).date()
        healthy = _store is not None and _store.covers(today)
        await asyncio.sleep(ok_interval if healthy else retry_interval)


def service_window(now: float) -> List[date]:
    """Service days that can have vehicles on the road at `now`."""
    today = datetime.fromtimestamp(now, CALGARY_TZ).date()
    return [today - timedelta(days=1), today]
