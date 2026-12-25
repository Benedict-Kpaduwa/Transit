"""
Will the rider make their connection?

The planner only says that there are four minutes to change. Whether four is
plenty depends on how late the first vehicle tends to run and how early the
second one tends to leave, which reliability.py has been recording.
"""

from datetime import datetime
from typing import Callable, List, Optional

from services import reliability
from services.city import LOCAL_TZ
from services.reliability import Spread

# At or above this it isn't worth worrying about; below the second, have a plan B.
LIKELY_PERCENT, RISKY_PERCENT = 85, 60
# Without any history, less spare time than this is still worth pointing out.
TIGHT_SECONDS = 120


def _middle(spread: Spread) -> int:
    half, so_far = sum(spread.values()) / 2, 0
    for minutes in sorted(spread):
        so_far += spread[minutes]
        if so_far >= half:
            return minutes
    return 0


def _around_prediction(spread: Spread) -> Spread:
    """
    A live prediction already counts the delay so far, but can still turn out
    wrong. Allow for as much variation as the route usually shows: that is on
    the cautious side, since a prediction beats no information.
    """
    usual = _middle(spread)
    return {minutes - usual: n for minutes, n in spread.items()}


def chance(first: Spread, second: Spread, spare: float) -> float:
    """
    How often a rider with `spare` seconds in hand catches the second vehicle,
    from 0 to 1. The two are taken to be late independently of each other.
    """
    caught = sum(
        n * m
        for a, n in first.items()
        for b, m in second.items()
        if spare + (b - a) * 60 >= 0
    )
    return caught / (sum(first.values()) * sum(second.values()))


SpreadOf = Callable[[str, datetime], Optional[Spread]]


def _spread(ride: dict, route: str, at: int, spread_of: SpreadOf) -> Optional[Spread]:
    found = spread_of(route, datetime.fromtimestamp(at, LOCAL_TZ))
    return _around_prediction(found) if found and ride["realtime"] else found


def assess(
    first: dict, second: dict, walking: int, routes: tuple, spread_of: SpreadOf = reliability.spread
) -> dict:
    """
    The change between two rides, `walking` seconds apart. `routes` are the
    names their delays are recorded under.
    """
    spare = second["departure_time"] - first["arrival_time"] - walking
    before = _spread(first, routes[0], first["arrival_time"], spread_of)
    after = _spread(second, routes[1], second["departure_time"], spread_of)
    percent = None
    if before and after:
        # To the nearest five: anything finer would claim more than is known.
        percent = min(95, max(5, 5 * round(20 * chance(before, after, spare))))
    if percent is None:
        level = "tight" if spare < TIGHT_SECONDS else None
    else:
        level = (
            "likely" if percent >= LIKELY_PERCENT else "tight" if percent >= RISKY_PERCENT else "risky"
        )
    return {
        "spare_seconds": spare,
        "percent": percent,
        "level": level,
        # What they'd be waiting for otherwise.
        "next_departure": next(
            (t for t in second["later_departures"] if t > second["departure_time"]), None
        ),
    }


def add_to(segments: List[dict], route_name: Callable[[dict], str]) -> None:
    """Put the odds on every ride that has to be changed to."""
    previous, walking = None, 0
    for segment in segments:
        if segment["type"] != "transit":
            walking += segment["duration"]
            continue
        segment["connection"] = previous and assess(
            previous, segment, walking, (route_name(previous), route_name(segment))
        )
        previous, walking = segment, 0
