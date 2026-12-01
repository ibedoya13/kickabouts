"""In-process rate limiting for the public OCR endpoints.

The API is reachable from the internet with a shared secret, so the secret
alone is not a budget: if it leaks, whoever holds it could ask for OCR
forever. The Worker caps the honest traffic, and this module caps everything
that reaches the service, including the traffic that bypasses the Worker.

The counter lives in the process memory. The service runs with
``--max-instances 1`` and ``--concurrency 1``, so there is a single instance
holding the state and the accounting is exact for this deployment; with more
instances the limit would become approximate (each instance would allow its
own quota), which is why the sizing is documented as part of this module.
"""

from __future__ import annotations

import time
from collections import defaultdict, deque
from dataclasses import dataclass

# Requests per minute a single client may make. A real match needs one or two
# extractions; the limit only stops a runaway client.
REQUESTS_PER_MINUTE = 10

# Requests per day a single client may make. This is the hard ceiling on what
# one leaked key can cost.
REQUESTS_PER_DAY = 200

# How many distinct clients are tracked. The map is pruned on every call, so
# this only bounds the memory of a flood from many addresses.
MAX_TRACKED_CLIENTS = 10_000


@dataclass
class _Window:
    """Sliding windows of request timestamps for one client."""

    minute: deque[float]
    day: deque[float]


class RateLimiter:
    """Sliding-window limiter over the request timestamps of each client."""

    def __init__(
        self,
        requests_per_minute: int = REQUESTS_PER_MINUTE,
        requests_per_day: int = REQUESTS_PER_DAY,
        max_clients: int = MAX_TRACKED_CLIENTS,
    ) -> None:
        self._per_minute = requests_per_minute
        self._per_day = requests_per_day
        self._max_clients = max_clients
        self._clients: dict[str, _Window] = defaultdict(
            lambda: _Window(deque(), deque())
        )

    def check(self, client: str, now: float | None = None) -> tuple[bool, int]:
        """Registers a request and tells whether it is allowed.

        Returns the decision and the seconds to wait before retrying (0 when
        the request is allowed).
        """
        moment = time.monotonic() if now is None else now
        window = self._clients[client]

        while window.minute and moment - window.minute[0] >= 60:
            window.minute.popleft()
        while window.day and moment - window.day[0] >= 86_400:
            window.day.popleft()

        if len(window.minute) >= self._per_minute:
            return False, max(1, int(60 - (moment - window.minute[0])))
        if len(window.day) >= self._per_day:
            return False, max(1, int(86_400 - (moment - window.day[0])))

        window.minute.append(moment)
        window.day.append(moment)

        if len(self._clients) > self._max_clients:
            self._prune(moment)

        return True, 0

    def _prune(self, moment: float) -> None:
        """Drops the clients that have been quiet for over a minute."""
        for client in [
            key
            for key, window in self._clients.items()
            if not window.minute or moment - window.minute[-1] >= 60
        ]:
            del self._clients[client]


# One limiter for the process.
limiter = RateLimiter()


def client_key(headers: dict[str, str], peer: str | None) -> str:
    """The identity a request is counted against.

    Cloud Run sets ``X-Forwarded-For`` to the client address. It is the
    closest thing to a source address this service can see, and it is only a
    hint: a caller can forge it. It is used to slow down a runaway client,
    not to authenticate it (the shared secret does that).
    """
    forwarded = headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return peer or "unknown"
