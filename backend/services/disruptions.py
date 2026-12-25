"""
Which service alerts mean "don't go this way".

Most alerts are about a moved stop or a detour, and the route is still the way
to go. This picks out the ones saying that a line, or part of it, isn't
running. Cities say so in different places: Edmonton in the feed's own
"effect", Calgary in the HTML, and Toronto only in words.

Words can be misread, so nothing found here ever hides a trip. It is used to
offer another way as well, and to say why.
"""

import re
from typing import List, NamedTuple, Optional, Set, Tuple

import numpy as np

from services import network
from services.gtfs_static import GtfsStore
from services.language import capital, tr
from services.schedule_planner import Avoid

# An alert without an end is about now, unless it has already lasted a while.
PASSING_SECONDS = 3 * 3600
LASTING_SECONDS = 24 * 3600

_STOPPED = re.compile(
    r"\bno (?:(?!change|impact|effect|longer)[\w-]+ ){0,2}service\b(?! (?:change|impact|disruption|interruption))"
    r"|\bservice (?:is |has been |will be )?(?:temporarily )?suspended\b"
    r"|\b(?:is|are) (?:currently |temporarily )?not (?:running|operating)\b",
    re.I,
)
_NOT_SERVICE = re.compile(r"\b(?:elevator|escalator|washroom|ticket machine|fare machine)", re.I)
_BETWEEN = re.compile(
    r"\bbetween (?P<a>.{2,60}?) and (?P<b>.{2,60}?)"
    r"(?= stations?\b| stn\b| due\b| because\b| while\b| until\b| for\b| from\b|[.,;:\n(]|$)",
    re.I,
)
# "Line 2 Bloor-Danforth: ..." is about line 2, though it also lists every route it meets.
_SUBJECT = re.compile(r"^(?:Line |Route )?(\w+)\b[^:\n]{0,40}:")


class Closure(NamedTuple):
    alert_id: str
    route: str  # its short name
    label: str  # what riders call it
    route_ids: frozenset
    # Stops between which it doesn't run, or None for all of it.
    section: Optional[frozenset]
    # Stops where it doesn't call, though it may pass through.
    closed: frozenset


def is_stopped(alert: dict) -> bool:
    """Whether an alert says that something isn't running."""
    if alert.get("effect") == "NO_SERVICE":
        return True
    sentences = re.split(r"(?<=[.!?])\s|\n", f"{alert['title']}\n{alert['description']}")
    return any(_STOPPED.search(s) and not _NOT_SERVICE.search(s) for s in sentences)


def _applies(alert: dict, when: float, now: float) -> bool:
    """Whether it will still matter when the trip is made."""
    if alert.get("ends_at"):
        return when < alert["ends_at"]
    started = alert.get("starts_at")
    lasting = started is not None and now - started > LASTING_SECONDS
    return lasting or when < now + PASSING_SECONDS


def _subjects(alert: dict) -> List[str]:
    for text in (alert["description"], alert["title"]):
        found = _SUBJECT.match(text)
        if found and found.group(1) in alert["routes"]:
            return [found.group(1)]
    return alert["routes"]


def _bare(name: str) -> str:
    """A station's name, without "Station" and punctuation, to compare."""
    words = re.findall(r"[a-z0-9]+", network.plain(name))
    return " ".join(w for w in words if w not in ("station", "stations", "stn", "the"))


def _section(store: GtfsStore, route: str, text: str) -> Optional[frozenset]:
    """The stops of a line from one named station to another."""
    found = _BETWEEN.search(text)
    if not found:
        return None
    ends = _bare(found["a"]), _bare(found["b"])
    shut: Set[str] = set()
    for trip in network.line_trips(store, route):
        names = [_station_at(store, i) for i in store.st_stop[trip.start : trip.end]]
        if ends[0] in names and ends[1] in names:
            lo, hi = sorted((names.index(ends[0]), names.index(ends[1])))
            shut |= set(names[lo : hi + 1])
    if not shut:
        return None
    # Every platform of those stations: other trips can use other ones.
    rows = [
        store.st_stop[t.start : t.end]
        for route_id in store.route_ids(route) for t in store.trips_on_route(route_id)
    ]
    return frozenset(
        store.stop_ids[i] for i in np.unique(np.concatenate(rows)) if _station_at(store, i) in shut
    )


def _station_at(store: GtfsStore, stop: int) -> str:
    return _bare(network.station_name(store.stops[store.stop_ids[stop]]["stop_name"]))


def closures(
    store: GtfsStore, alerts: Optional[List[dict]], when: float, now: float
) -> List[Closure]:
    """What isn't running at the time of a trip."""
    found = []
    for alert in alerts or []:
        if not is_stopped(alert) or not _applies(alert, when, now):
            continue
        for name in _subjects(alert):
            route = store.route(name)
            if route is None:
                continue
            section = None
            if route["vehicle_type"] == "CTrain":
                section = _section(store, name, f"{alert['title']}\n{alert['description']}")
            found.append(
                Closure(
                    alert["id"], name, route["line_label"] or name,
                    frozenset(store.route_ids(name)), section,
                    frozenset(alert["stops"] if section is None else ()),
                )
            )
    return found


def unwanted(store: GtfsStore, names: List[str]) -> List[Closure]:
    """Routes a rider has asked to go without."""
    return [
        Closure(
            "", route["route_short_name"], route["line_label"] or route["route_short_name"],
            frozenset(store.route_ids(name)), None, frozenset(),
        )
        for name in names
        if (route := store.route(name))
    ]


def blocks(store: GtfsStore, closure: Closure, ride: dict) -> bool:
    """Whether a planned ride needs what isn't running."""
    route = store.route(ride["route_id"])
    if route is None or route["route_short_name"] != store.routes[min(closure.route_ids)]["route_short_name"]:
        return False
    if closure.closed:
        return bool({ride["from"]["stop_id"], ride["to"]["stop_id"]} & closure.closed)
    if closure.section is None:
        return True
    ids = [s["stop_id"] for s in ride["stops"]]
    return any(a in closure.section and b in closure.section for a, b in zip(ids, ids[1:]))


def avoiding(
    store: GtfsStore, closed: List[Closure], cancelled: Tuple[str, ...] = ()
) -> Avoid:
    """The same, as the timetable planner needs it."""
    routes: Set[str] = set()
    sections: List[Tuple[frozenset, np.ndarray]] = []
    stops: Set[int] = set()
    for c in closed:
        if c.closed:
            stops |= {store.stop_index[s] for s in c.closed if s in store.stop_index}
        elif c.section is None:
            routes |= c.route_ids
        else:
            sections.append((c.route_ids, np.array([store.stop_index[s] for s in c.section])))
    return Avoid(frozenset(cancelled), frozenset(routes), tuple(sections), frozenset(stops))


def names(closed: List[Closure]) -> List[str]:
    return list(dict.fromkeys(capital(tr(c.label)) for c in closed))

