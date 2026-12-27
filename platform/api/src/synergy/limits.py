"""Slows down anybody hammering the pages that work without signing in."""

import time

from fastapi import Request

from synergy.config import get_settings

OPEN = ("/api/shared", "/api/auth", "/api/invites")
MOST, WINDOW, PEOPLE = 60, 60, 10_000  # requests, seconds, and addresses to remember
seen: dict[tuple[str, int], int] = {}  # one API process, so this is enough


def address(request: Request) -> str:
    """Only the tunnel can reach the server in production, and Cloudflare sets this header."""
    if get_settings().is_production and (real := request.headers.get("cf-connecting-ip")):
        return real
    return request.client.host if request.client else ""


def too_many(request: Request) -> bool:
    if not request.url.path.startswith(OPEN):
        return False
    window = int(time.monotonic() // WINDOW)
    key = (address(request), window)
    if len(seen) >= PEOPLE:
        seen.clear()
    for old in [k for k in seen if k[1] != window]:
        del seen[old]
    seen[key] = seen.get(key, 0) + 1
    return seen[key] > MOST
