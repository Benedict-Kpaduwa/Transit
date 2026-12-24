"""
How punctual each route really is.

The city publishes predictions, not history, so this watches the realtime feed
and notes how late every trip was at each stop as it got there. Counts are kept
per route, day and hour in a small SQLite file: nothing about riders is stored.
"""

import asyncio
import logging
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, List, Optional, Tuple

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

Counts = Dict[Tuple[str, str, int], List[int]]


class Recorder:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        # trip id -> (service day, next stop's row, delay there)
        self._heading_for: Dict[str, tuple] = {}
        with self._connect() as db:
            db.execute(_SCHEMA)

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path, timeout=10)

    def observe(
        self, store: GtfsStore, updates: Dict[str, TripUpdate], now: float
    ) -> Counts:
        """
        Compare with the last look at the feed. A trip whose next stop has
        changed has served the old one, and the last prediction for that stop
        is as good a record of its arrival as the city publishes.
        """
        counts: Counts = {}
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
            tally = counts.setdefault((route, when.date().isoformat(), when.hour), [0, 0, 0, 0])
            tally[0] += 1
            tally[1] += EARLY_SECONDS <= delay <= LATE_SECONDS
            tally[2] += delay > LATE_SECONDS
            tally[3] += delay
        self._heading_for = current
        return counts

    def save(self, counts: Counts) -> None:
        if not counts:
            return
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

    def prune(self, now: float) -> None:
        oldest = datetime.fromtimestamp(now, LOCAL_TZ).date() - timedelta(days=KEEP_DAYS)
        with self._connect() as db:
            db.execute("DELETE FROM punctuality WHERE day < ?", (oldest.isoformat(),))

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
                counts = await asyncio.to_thread(_recorder.observe, store, updates, now)
                await asyncio.to_thread(_recorder.save, counts)
            if now - pruned > 24 * 3600:
                await asyncio.to_thread(_recorder.prune, now)
                pruned = now
        except Exception:
            log.exception("Punctuality sample failed")
        await asyncio.sleep(SAMPLE_SECONDS)
