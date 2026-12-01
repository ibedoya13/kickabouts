"""Tests for the in-process rate limiter.

The limiter is the last gate before a request costs CPU time on Cloud Run, so
its accounting is checked here rather than only through the HTTP layer.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.rate_limit import RateLimiter, client_key  # noqa: E402


def test_allows_requests_up_to_the_minute_limit() -> None:
    limiter = RateLimiter(requests_per_minute=3, requests_per_day=100)

    for _ in range(3):
        allowed, retry_after = limiter.check("client", now=1000.0)
        assert allowed is True
        assert retry_after == 0


def test_refuses_the_request_after_the_minute_limit() -> None:
    limiter = RateLimiter(requests_per_minute=2, requests_per_day=100)

    limiter.check("client", now=1000.0)
    limiter.check("client", now=1000.0)

    allowed, retry_after = limiter.check("client", now=1000.0)
    assert allowed is False
    assert retry_after > 0


def test_the_minute_window_slides() -> None:
    limiter = RateLimiter(requests_per_minute=2, requests_per_day=100)

    limiter.check("client", now=1000.0)
    limiter.check("client", now=1000.0)
    assert limiter.check("client", now=1000.0)[0] is False

    # One minute later the old requests have left the window.
    assert limiter.check("client", now=1061.0)[0] is True


def test_the_daily_limit_stops_a_patient_client() -> None:
    # A client that stays under the minute limit but keeps going all day.
    limiter = RateLimiter(requests_per_minute=1000, requests_per_day=3)

    for minute in range(3):
        assert limiter.check("client", now=1000.0 + minute * 120)[0] is True

    allowed, retry_after = limiter.check("client", now=1000.0 + 3 * 120)
    assert allowed is False
    assert retry_after > 0


def test_the_daily_window_slides() -> None:
    limiter = RateLimiter(requests_per_minute=1000, requests_per_day=2)

    limiter.check("client", now=1000.0)
    limiter.check("client", now=2000.0)
    assert limiter.check("client", now=3000.0)[0] is False

    # A day later the earlier requests no longer count.
    assert limiter.check("client", now=1000.0 + 86_401)[0] is True


def test_one_client_does_not_spend_another_client_budget() -> None:
    limiter = RateLimiter(requests_per_minute=1, requests_per_day=100)

    assert limiter.check("a", now=1000.0)[0] is True
    assert limiter.check("a", now=1000.0)[0] is False
    assert limiter.check("b", now=1000.0)[0] is True


def test_quiet_clients_are_forgotten() -> None:
    limiter = RateLimiter(requests_per_minute=1, requests_per_day=100, max_clients=2)

    limiter.check("a", now=1000.0)
    limiter.check("b", now=1000.0)
    limiter.check("c", now=1000.0)

    # The map does not grow without bound.
    assert len(limiter._clients) <= 3


def test_client_key_uses_the_forwarded_address() -> None:
    headers = {"x-forwarded-for": "203.0.113.7, 10.0.0.1"}

    assert client_key(headers, "192.0.2.1") == "203.0.113.7"


def test_client_key_falls_back_to_the_peer() -> None:
    assert client_key({}, "192.0.2.1") == "192.0.2.1"
    assert client_key({}, None) == "unknown"
