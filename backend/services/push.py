"""
Web push: disruptions on watched routes, and when to leave for work or home.

A subscriber is a browser's push address plus what it asked to hear about:
route names, and a commute as stops and times (see commute.py). There are no
accounts, names or addresses, and unsubscribing deletes all of it.
"""

import asyncio
import json
import logging
import os
import sqlite3
import time
from datetime import datetime
from hashlib import sha256
from pathlib import Path
from typing import Dict, List, NamedTuple, Optional, Tuple
from urllib.parse import urlencode, urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from py_vapid import Vapid02
from py_vapid.utils import b64urlencode
from pydantic import BaseModel, Field, field_validator

from config import settings
from services import commute as commutes, language
from services.city import CITY, LOCAL_TZ
from services.gtfs_static import GtfsStore, get_store
from services.language import tr
from services.realtime import TripUpdate, get_alerts, get_trip_updates, resolve

log = logging.getLogger("transit.push")

CHECK_SECONDS = 30
# The browser makers' push services. Subscribers name the address we post to,
# so without this list they could aim the server at anything.
PUSH_HOSTS = (
    "fcm.googleapis.com",
    "updates.push.services.mozilla.com",
    ".push.apple.com",
    ".notify.windows.com",
)
MAX_SUBSCRIBERS = 50_000
# Browsers renew their subscription whenever the app is opened.
FORGET_DAYS = 180
# Alerts that come at night wait for the morning.
QUIET_FROM, QUIET_UNTIL = 23, 6
# An alert that drops out of the feed and returns within this is the same one.
REMEMBER_ALERT_SECONDS = 24 * 3600
# More at once than this become one message.
MAX_SEPARATE_ALERTS = 3
# A change to a plan already announced is worth another message.
CHANGED_SECONDS = 4 * 60
MAX_CHANGES = 3
# How long after the time to leave it is still worth saying so.
STILL_USEFUL_SECONDS = 30 * 60


class Keys(BaseModel):
    p256dh: str = Field(max_length=200)
    auth: str = Field(max_length=100)


class Address(BaseModel):
    endpoint: str = Field(max_length=1000)
    keys: Keys

    @field_validator("endpoint")
    @classmethod
    def _known_service(cls, endpoint: str) -> str:
        parts = urlsplit(endpoint)
        host = parts.hostname or ""
        known = any(host.endswith(h) if h[0] == "." else host == h for h in PUSH_HOSTS)
        if parts.scheme != "https" or parts.port not in (None, 443) or not known:
            raise ValueError("not a push service we know")
        return endpoint


class Wishes(BaseModel):
    """What a subscriber wants to hear about."""

    subscription: Address
    routes: List[str] = Field(default=[], max_length=100)
    commute: Optional[commutes.Commute] = None
    lead_minutes: int = Field(10, ge=0, le=60)
    lang: language.Language = "en"


class Message(NamedTuple):
    title: str
    body: str
    tag: str  # a later message with the same tag replaces this one
    link: str  # what tapping it opens: see frontend/src/lib/share-link.ts


class Subscriber(NamedTuple):
    id: str
    address: dict
    routes: List[str]
    commute: Optional[commutes.Commute]
    lead_minutes: int
    seen: Dict[str, int]  # alert id -> when it was last in the feed
    told: dict  # the commute last announced
    lang: str


# ----------------------------------------------------------------------
# Storage
# ----------------------------------------------------------------------

_SCHEMA = """
CREATE TABLE IF NOT EXISTS subscribers (
    id TEXT PRIMARY KEY, address TEXT NOT NULL,
    routes TEXT NOT NULL, commute TEXT, lead_minutes INTEGER NOT NULL,
    seen TEXT NOT NULL DEFAULT '{}', told TEXT NOT NULL DEFAULT '{}',
    renewed INTEGER NOT NULL, lang TEXT NOT NULL DEFAULT 'en'
) WITHOUT ROWID
"""


def subscriber_id(endpoint: str) -> str:
    return sha256(endpoint.encode()).hexdigest()


class Subscribers:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        with self._connect() as db:
            db.execute(_SCHEMA)
            if "lang" not in {c[1] for c in db.execute("PRAGMA table_info(subscribers)")}:
                # From before there was a choice.
                db.execute("ALTER TABLE subscribers ADD COLUMN lang TEXT NOT NULL DEFAULT 'en'")
        path.chmod(0o600)

    def _connect(self) -> sqlite3.Connection:
        return sqlite3.connect(self.path, timeout=10)

    def save(self, wishes: Wishes, alerts: Optional[List[dict]], now: float) -> bool:
        """Add or update. True if this browser is new here."""
        key = subscriber_id(wishes.subscription.endpoint)
        with self._connect() as db:
            before = db.execute(
                "SELECT routes, seen FROM subscribers WHERE id = ?", (key,)
            ).fetchone()
            if not before:
                (count,) = db.execute("SELECT COUNT(*) FROM subscribers").fetchone()
                if count >= MAX_SUBSCRIBERS:
                    raise OverflowError("too many subscribers")
            # Alerts already on a route when it is first watched are on the
            # rider's screen; only later ones are news.
            added = set(wishes.routes) - set(json.loads(before[0]) if before else [])
            seen = json.loads(before[1]) if before else {}
            seen |= {a["id"]: int(now) for a in alerts or [] if added & set(a["routes"])}
            db.execute(
                """INSERT INTO subscribers (id, address, routes, commute, lead_minutes, seen, renewed, lang)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                   ON CONFLICT (id) DO UPDATE SET
                       address = excluded.address, routes = excluded.routes,
                       commute = excluded.commute, lead_minutes = excluded.lead_minutes,
                       seen = excluded.seen, renewed = excluded.renewed,
                       lang = excluded.lang""",
                (
                    key, wishes.subscription.model_dump_json(), json.dumps(wishes.routes),
                    wishes.commute.model_dump_json() if wishes.commute else None,
                    wishes.lead_minutes, json.dumps(seen), int(now), wishes.lang,
                ),
            )
        return not before

    def all(self) -> List[Subscriber]:
        with self._connect() as db:
            rows = db.execute(
                """SELECT id, address, routes, commute, lead_minutes, seen, told, lang
                   FROM subscribers"""
            ).fetchall()
        return [
            Subscriber(
                key, json.loads(address), json.loads(routes),
                commutes.Commute.model_validate_json(commute) if commute else None,
                lead, json.loads(seen), json.loads(told), lang,
            )
            for key, address, routes, commute, lead, seen, told, lang in rows
        ]

    def any(self) -> bool:
        with self._connect() as db:
            return db.execute("SELECT 1 FROM subscribers LIMIT 1").fetchone() is not None

    def remember(self, subscriber: Subscriber, seen: dict, told: dict) -> None:
        with self._connect() as db:
            db.execute(
                "UPDATE subscribers SET seen = ?, told = ? WHERE id = ?",
                (json.dumps(seen), json.dumps(told), subscriber.id),
            )

    def forget(self, key: str) -> None:
        with self._connect() as db:
            db.execute("DELETE FROM subscribers WHERE id = ?", (key,))

    def prune(self, now: float) -> None:
        with self._connect() as db:
            db.execute(
                "DELETE FROM subscribers WHERE renewed < ?", (int(now) - FORGET_DAYS * 86400,)
            )


# ----------------------------------------------------------------------
# What to say
# ----------------------------------------------------------------------


def _link(**params: str) -> str:
    return f"/#{urlencode({**params, 'city': CITY.id})}"


def _clock(stamp: float) -> str:
    return language.clock(datetime.fromtimestamp(stamp, LOCAL_TZ))


def _first_ride(plan: dict) -> str:
    ride = plan["rides"][0]
    late = round((ride["departs"] - ride["scheduled"]) / 60)
    how = (
        "" if not ride["realtime"]
        else tr(" ({count} min late)", count=late) if late >= 2 else tr(" (on time)")
    )
    changes = len(plan["rides"]) - 1
    more = "" if not changes else (
        tr(", 1 change") if changes == 1 else tr(", {count} changes", count=changes)
    )
    return tr(
        "{name} at {time}{how} from {stop}{changes}. Arrive {arrival}.",
        name=commutes.ride_name(ride["name"]), time=_clock(ride["departs"]), how=how, stop=ride["from"],
        changes=more, arrival=_clock(plan["arrive_at"]),
    )


def alert_messages(
    subscriber: Subscriber, alerts: Optional[List[dict]], now: float
) -> Tuple[List[Message], dict]:
    """New disruptions on watched routes, and the alerts now known about."""
    seen = {k: t for k, t in subscriber.seen.items() if now - t < REMEMBER_ALERT_SECONDS}
    if alerts is None:
        return [], subscriber.seen
    watched = set(subscriber.routes)
    relevant = [a for a in alerts if watched & set(a["routes"])]
    fresh = [a for a in relevant if a["id"] not in seen]
    hour = datetime.fromtimestamp(now, LOCAL_TZ).hour
    if fresh and (hour >= QUIET_FROM or hour < QUIET_UNTIL):
        fresh_ids = {a["id"] for a in fresh}
        return [], seen | {a["id"]: int(now) for a in relevant if a["id"] not in fresh_ids}
    seen |= {a["id"]: int(now) for a in relevant}

    def routes(alert: dict) -> str:
        return ", ".join(r for r in alert["routes"] if r in watched)

    if len(fresh) > MAX_SEPARATE_ALERTS:
        body = "\n".join(f"{routes(a)}: {a['title']}" for a in fresh[:6])
        return [Message(tr("{count} new alerts on your routes", count=len(fresh)), body, "alerts", _link(alerts="1"))], seen
    return [
        Message(
            tr("Route {routes}: {title}", routes=routes(a), title=a["title"]), a["description"][:300], f"alert-{a['id']}",
            _link(alerts="1"),
        )
        for a in fresh
    ], seen


def _still_running(
    store: GtfsStore, updates: Dict[str, TripUpdate], told: dict, now: float
) -> Optional[int]:
    """When the vehicle we told them about leaves now, or None if it's cancelled."""
    update = updates.get(told["trip"])
    if update is None:
        return told["departs"]
    if update.cancelled:
        return None
    trip = store.trips.get(told["trip"])
    live = resolve(store, trip, update, now) if trip else None
    return live.times.get(told["row"], told["departs"]) if live else told["departs"]


def commute_message(
    subscriber: Subscriber, store: GtfsStore, updates: Dict[str, TripUpdate],
    alerts: Optional[List[dict]], now: float,
) -> Tuple[Optional[Message], dict]:
    """Time to leave, or a change since we said so. And what has been said."""
    told = subscriber.told
    coming = commutes.upcoming(subscriber.commute, now) if subscriber.commute else None
    if coming is None or coming.target - now > commutes.SEARCH_SECONDS:
        return None, told
    key = f"{coming.direction}:{coming.day}"
    again = told.get("key") == key
    link = _link(commute=coming.direction)
    if commutes.missing_stops(store, coming.way):
        if again:
            return None, told
        return Message(
            tr("Your commute needs another look"),
            tr("A stop on it has changed. Open the app to update it."), "commute", link,
        ), {"key": key, "done": True}
    known = (store, updates, coming.direction, coming.way, coming.target, now)

    if again:
        if told.get("done") or now > told["departs"] + commutes.MAX_DELAY_SECONDS:
            return None, told
        departs = _still_running(store, updates, told, now)
        if departs is not None and departs < now:
            return None, {**told, "done": True}  # it has gone, with them on it
        if departs is not None and abs(departs - told["departs"]) < CHANGED_SECONDS:
            return None, told
        plan = commutes.journey(*known)
        if plan is None:
            return None, told
        what = {"time": _clock(told["scheduled"]), "name": commutes.ride_name(told["name"])}
        if departs is None:
            title = tr("The {time} {name} is cancelled", **what)
        else:
            late = round((departs - told["scheduled"]) / 60)
            title = (
                tr("The {time} {name} is {count} min late", count=late, **what) if late > 0
                else tr("The {time} {name} is back on time", **what)
            )
        body = tr("Leave by {time}. {ride}", time=_clock(plan["leave_at"]), ride=_first_ride(plan))
        changes = told["changes"] + 1
        return Message(title, body, "commute", link), {
            **_telling(key, plan), "changes": changes, "done": changes >= MAX_CHANGES
        }

    plan = commutes.journey(*known)
    if plan is None or plan["leave_at"] - now > subscriber.lead_minutes * 60:
        return None, told
    # Say nothing about a trip they must have made already.
    usual = commutes.journey(store, {}, *known[2:5], min(now, coming.target))
    if usual and now > usual["leave_at"] + STILL_USEFUL_SECONDS:
        return None, told
    lines = [_first_ride(plan)]
    if gone := commutes.cancelled_ride(*known):
        lines.append(
            tr("The {time} {name} is cancelled", time=_clock(gone["scheduled"]), name=commutes.ride_name(gone["name"]))
            + "."
        )
    lines += [tr("Alert: {title}", title=a["title"]) for a in commutes.affecting(alerts, plan)[:2]]
    # Whole sentences, so that each can be translated.
    if plan["leave_at"] <= now + 60:
        title = {"work": tr("Leave now for work"), "home": tr("Leave now for home")}
    else:
        by = {"time": _clock(plan["leave_at"])}
        title = {
            "work": tr("Leave by {time} for work", **by), "home": tr("Leave by {time} for home", **by)
        }
    return (
        Message(title[coming.direction], "\n".join(lines), "commute", link),
        {**_telling(key, plan), "changes": 0},
    )


def _telling(key: str, plan: dict) -> dict:
    ride = plan["rides"][0]
    return {
        "key": key, "trip": ride["trip_id"], "row": ride["row"], "name": ride["name"],
        "departs": ride["departs"], "scheduled": ride["scheduled"],
    }


# ----------------------------------------------------------------------
# Sending
# ----------------------------------------------------------------------


def _load_key(folder: Path) -> Vapid02:
    """
    The key that proves messages come from this server. Made on first use and
    shared by every city: a browser keeps one subscription for the whole site.
    """
    path = folder / "push-key.pem"
    if not path.exists():
        folder.mkdir(parents=True, exist_ok=True)
        pem = ec.generate_private_key(ec.SECP256R1()).private_bytes(
            serialization.Encoding.PEM,
            serialization.PrivateFormat.PKCS8,
            serialization.NoEncryption(),
        )
        mine = folder / f"push-key.{os.getpid()}"
        with open(os.open(mine, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "wb") as f:
            f.write(pem)
        try:
            os.link(mine, path)  # fails if another city's process got here first
        except FileExistsError:
            pass
        finally:
            mine.unlink()
    return Vapid02.from_pem(path.read_bytes())


_key: Optional[Vapid02] = None
_subscribers: Optional[Subscribers] = None


def public_key() -> Optional[str]:
    """What a browser needs to subscribe, or None while push is unavailable."""
    if _key is None or _subscribers is None:
        return None
    return b64urlencode(
        _key.public_key.public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint
        )
    )


def _post(address: dict, message: Message) -> bool:
    """False if the address is no good any more. Raises if it's worth retrying."""
    # Imported here because it is large, and most of these processes never push.
    from pywebpush import WebPushException, webpush

    try:
        webpush(
            address,
            json.dumps({"title": message.title, "body": message.body, "tag": message.tag, "url": message.link}),
            vapid_private_key=_key,
            vapid_claims={"sub": settings.site_url},
            ttl=30 * 60 if message.tag == "commute" else 6 * 3600,
            headers={"Urgency": "high"},
            timeout=10,
        )
    except WebPushException as e:
        code = e.response.status_code if e.response is not None else 0
        if 400 <= code < 500 and code != 429:
            log.info("A push address was refused (%s) and is forgotten", code)
            return False
        raise
    return True


def _tick(
    subscribers: Subscribers, store: GtfsStore, updates: Dict[str, TripUpdate],
    alerts: Optional[List[dict]], now: float,
) -> None:
    for subscriber in subscribers.all():
        try:
            language.use(subscriber.lang)
            messages, seen = alert_messages(subscriber, alerts, now)
            leave, told = commute_message(subscriber, store, updates, alerts, now)
            for message in [*messages, *([leave] if leave else [])]:
                if not _post(subscriber.address, message):
                    subscribers.forget(subscriber.id)
                    break
            else:
                if seen != subscriber.seen or told != subscriber.told:
                    subscribers.remember(subscriber, seen, told)
        except Exception as e:
            # Nothing was marked as said, so the next round tries again. Just
            # the type: the messages hold push addresses.
            log.warning("Couldn't notify a subscriber: %s", type(e).__name__)


def open_store() -> bool:
    global _key, _subscribers
    folder = Path(settings.data_dir)
    try:
        _key = _load_key(folder)
        _subscribers = Subscribers(folder / f"push-{CITY.id}.sqlite3")
    except (OSError, sqlite3.Error, ValueError):
        log.exception("Can't open the push files; notifications are off")
        return False
    return True


async def subscribe(wishes: Wishes) -> None:
    language.use(wishes.lang)
    alerts = await get_alerts()
    new = await asyncio.to_thread(_subscribers.save, wishes, alerts, time.time())
    if not new:
        return
    hello = Message(
        tr("Notifications are on"),
        tr("You'll hear when it's time to leave, and about trouble on routes you watch."),
        "hello", _link(alerts="1"),
    )
    try:
        await asyncio.to_thread(_post, wishes.subscription.model_dump(), hello)
    except Exception as e:
        log.warning("Couldn't greet a new subscriber: %s", type(e).__name__)


async def unsubscribe(endpoint: str) -> None:
    await asyncio.to_thread(_subscribers.forget, subscriber_id(endpoint))


async def keep_sending() -> None:
    """Background task. Losing it costs notifications, never the service."""
    if not await asyncio.to_thread(open_store):
        return
    pruned = 0.0
    while True:
        try:
            now, store = time.time(), get_store()
            if store and await asyncio.to_thread(_subscribers.any):
                updates, alerts = await asyncio.gather(get_trip_updates(), get_alerts())
                await asyncio.to_thread(_tick, _subscribers, store, updates, alerts, now)
            if now - pruned > 86400:
                await asyncio.to_thread(_subscribers.prune, now)
                pruned = now
        except Exception:
            log.exception("Checking for notifications failed")
        await asyncio.sleep(CHECK_SECONDS)
