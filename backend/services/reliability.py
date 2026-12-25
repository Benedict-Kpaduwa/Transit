"""
How punctual each route really is.

The city publishes predictions, not history, so this watches the realtime feed
and notes how late every trip was at each stop as it got there. Counts are kept
in a small SQLite file: nothing about riders is stored.

Two things are kept. `punctuality` says how often a route is on time. `delays`
says how its delays are spread, which is what decides whether a connection
works: a route that is always two minutes late is easier to change from than
one that is early one day and ten minutes late the next.
"""

import asyncio
import logging
import sqlite3
import time
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional, Tuple

from config import settings
from services.city import CITY, LOCAL_TZ
from services.gtfs_static import GtfsStore, get_store
from services.realtime import TripUpdate, get_trip_updates, resolve

log = logging.getLogger("transit.reliability")

SAMPLE_SECONDS = 30
KEEP_DAYS = 90
WINDOW_DAYS = 28
# "On time" is no more than a minute early or five minutes late.
EARLY_SECONDS, LATE_SECONDS = -60, 300
# Predictions this far out are feed errors, not late buses.
IMPLAUSIBLE_SECONDS = 2 * 3600
# Fewer observations than this say more about chance than about the route.
MIN_OBSERVATIONS = 100

_SCHEMA = """
CREATE TABLE IF NOT EXISTS punctuality (
    route TEXT NOT NULL, day TEXT NOT NULL, hour INTEGER NOT NULL,
    observed INTEGER NOT NULL, on_time INTEGER NOT NULL,
    late INTEGER NOT NULL, delay_total INTEGER NOT NULL,
    PRIMARY KEY (route, day, hour)
) WITHOUT ROWID
"""

# By week and part of the day rather than by day and hour: a tenth of the size,
# and a route has to be seen often before its spread means anything.
_DELAYS_SCHEMA = """
CREATE TABLE IF NOT EXISTS delays (
    route TEXT NOT NULL, period TEXT NOT NULL, week TEXT NOT NULL,
    minutes INTEGER NOT NULL, observed INTEGER NOT NULL,
    PRIMARY KEY (route, period, week, minutes)
) WITHOUT ROWID
"""
# Anything beyond counts as this many minutes.
EARLIEST_MINUTES, LATEST_MINUTES = -10, 60


class Observation(NamedTuple):
    route: str
    due: datetime  # when the timetable had it at the stop
    delay: int  # seconds


# Minutes late -> how often.
Spread = Dict[int, int]


def period_of(when: datetime) -> str:
    """Rush hours run differently from evenings and weekends."""
    if when.weekday() >= 5:
        return "weekend"
    for name, until in (("early", 6), ("morning", 9), ("midday", 15), ("afternoon", 18)):
        if when.hour < until:
            return name
    return "evening"


def _week_of(day: date) -> str:
    return (day - timedelta(days=day.weekday())).isoformat()


class Recorder:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        # trip id -> (service day, next stop's row, delay there)
        self._heading_for: Dict[str, tuple] = {}
        with self._connect() as db:
            db.execute(_SCHEMA)
            db.execute(_DELAYS_SCHEMA)

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path, timeout=10)

    def observe(
        self, store: GtfsStore, updates: Dict[str, TripUpdate], now: float
    ) -> List[Observation]:
        """
        Compare with the last look at the feed. A trip whose next stop has
        changed has served the old one, and the last prediction for that stop
        is as good a record of its arrival as the city publishes.
        """
        seen: List[Observation] = []
        current = {}
        for trip_id, update in updates.items():
            trip = store.trips.get(trip_id)
            live = resolve(store, trip, update, now) if trip and not update.cancelled else None
            if live is None:
                continue
            row = live.first_row
            planned = store.day_start(live.day) + int(store.st_dep[row])
            current[trip_id] = (live.day, row, live.times[row] - planned, planned)
            before = self._heading_for.get(trip_id)
            if not before or before[0] != live.day or row <= before[1]:
                continue
            _, _, delay, due = before
            # A trip that hasn't started is only ever predicted to be on time.
            if before[1] == trip.start or abs(delay) > IMPLAUSIBLE_SECONDS:
                continue
            when = datetime.fromtimestamp(due, LOCAL_TZ)
            route = store.routes[trip.route_id]["route_short_name"]
            seen.append(Observation(route, when, delay))
        self._heading_for = current
        return seen

    def save(self, seen: List[Observation]) -> None:
        if not seen:
            return
        counts: Dict[Tuple[str, str, int], List[int]] = {}
        spread: Dict[Tuple[str, str, str, int], int] = {}
        for route, due, delay in seen:
            tally = counts.setdefault((route, due.date().isoformat(), due.hour), [0, 0, 0, 0])
            tally[0] += 1
            tally[1] += EARLY_SECONDS <= delay <= LATE_SECONDS
            tally[2] += delay > LATE_SECONDS
            tally[3] += delay
            minutes = min(LATEST_MINUTES, max(EARLIEST_MINUTES, round(delay / 60)))
            key = (route, period_of(due), _week_of(due.date()), minutes)
            spread[key] = spread.get(key, 0) + 1
        with self._connect() as db:
            db.executemany(
                """INSERT INTO punctuality VALUES (?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT (route, day, hour) DO UPDATE SET
                       observed = observed + excluded.observed,
                       on_time = on_time + excluded.on_time,
                       late = late + excluded.late,
                       delay_total = delay_total + excluded.delay_total""",
                [(*key, *tally) for key, tally in counts.items()],
            )
            db.executemany(
                """INSERT INTO delays VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT (route, period, week, minutes) DO UPDATE SET
                       observed = observed + excluded.observed""",
                [(*key, n) for key, n in spread.items()],
            )

    def prune(self, now: float) -> None:
        oldest = datetime.fromtimestamp(now, LOCAL_TZ).date() - timedelta(days=KEEP_DAYS)
        with self._connect() as db:
            db.execute("DELETE FROM punctuality WHERE day < ?", (oldest.isoformat(),))
            db.execute("DELETE FROM delays WHERE week < ?", (_week_of(oldest),))

    def spread(self, route: str, when: datetime, now: float) -> Optional[Spread]:
        """How late a route runs at this time of day, or at any time if that is all there is."""
        since = datetime.fromtimestamp(now, LOCAL_TZ).date() - timedelta(days=WINDOW_DAYS)
        with self._connect() as db:
            rows = db.execute(
                """SELECT period, minutes, SUM(observed) FROM delays
                   WHERE route = ? AND week >= ? GROUP BY period, minutes""",
                (route, _week_of(since)),
            ).fetchall()
        usual, any_time = {}, {}
        for period, minutes, observed in rows:
            any_time[minutes] = any_time.get(minutes, 0) + observed
            if period == period_of(when):
                usual[minutes] = observed
        for found in (usual, any_time):
            if sum(found.values()) >= MIN_OBSERVATIONS:
                return found
        return None

    def summary(self, now: float, route: Optional[str] = None) -> List[dict]:
        """Routes with enough observations, least punctual first."""
        since = datetime.fromtimestamp(now, LOCAL_TZ).date() - timedelta(days=WINDOW_DAYS)
        where, args = "day >= ?", [since.isoformat()]
        if route:
            where, args = where + " AND route = ?", args + [route]
        with self._connect() as db:
            rows = db.execute(
                f"""SELECT route, SUM(observed), SUM(on_time), SUM(late), SUM(delay_total),
                           COUNT(DISTINCT day)
                    FROM punctuality WHERE {where} GROUP BY route
                    HAVING SUM(observed) >= {MIN_OBSERVATIONS}""",
                args,
            ).fetchall()
        result = [
            {
                "route_short_name": name,
                "on_time_percent": round(100 * on_time / observed),
                "late_percent": round(100 * late / observed),
                "average_delay_seconds": round(total / observed),
                "observations": observed,
                "days": days,
            }
            for name, observed, on_time, late, total, days in rows
        ]
        return sorted(result, key=lambda r: r["on_time_percent"])


_recorder: Optional[Recorder] = None


def summary(route: Optional[str] = None) -> List[dict]:
    return _recorder.summary(time.time(), route) if _recorder else []


def spread(route: str, when: datetime) -> Optional[Spread]:
    if _recorder is None:
        return None
    try:
        return _recorder.spread(route, when, time.time())
    except sqlite3.Error:
        log.exception("Couldn't read the history file")
        return None


async def keep_recording() -> None:
    """Background task. Losing it costs statistics, never the service."""
    global _recorder
    history = "history.sqlite3" if CITY.id == "calgary" else f"history-{CITY.id}.sqlite3"
    try:
        _recorder = await asyncio.to_thread(Recorder, Path(settings.data_dir) / history)
    except (OSError, sqlite3.Error):
        log.exception("Can't open the history file; punctuality won't be recorded")
        return
    pruned = 0.0
    while True:
        try:
            now = time.time()
            store = get_store()
            if store:
                updates = await get_trip_updates()
                seen = await asyncio.to_thread(_recorder.observe, store, updates, now)
                await asyncio.to_thread(_recorder.save, seen)
            if now - pruned > 24 * 3600:
                await asyncio.to_thread(_recorder.prune, now)
                pruned = now
        except Exception:
            log.exception("Punctuality sample failed")
        await asyncio.sleep(SAMPLE_SECONDS)
