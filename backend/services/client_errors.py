"""
Crash reports from the web app.

Written to the server log and counted, so the uptime check can raise the alarm.
Browsers send only the message, the stack and the page: no location, no trip.
"""

import logging
import time
from collections import deque

from pydantic import BaseModel, Field

log = logging.getLogger("transit.client")

HOUR = 3600
# Enough to diagnose with; the rest of a storm is only counted.
MAX_LOGGED_PER_HOUR = 60

_recent: deque = deque(maxlen=10_000)


class ClientError(BaseModel):
    message: str = Field(max_length=500)
    stack: str = Field("", max_length=4000)
    page: str = Field("", max_length=200)


def _one_line(text: str) -> str:
    """Browsers can send anything; don't let them forge log lines."""
    return " | ".join(part.strip() for part in text.splitlines() if part.strip())


def last_hour() -> int:
    now = time.time()
    while _recent and now - _recent[0] > HOUR:
        _recent.popleft()
    return len(_recent)


def record(error: ClientError) -> None:
    seen = last_hour()
    _recent.append(time.time())
    if seen < MAX_LOGGED_PER_HOUR:
        log.error(
            "Web app error on %s: %s %s",
            _one_line(error.page), _one_line(error.message), _one_line(error.stack),
        )
