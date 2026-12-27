"""Asks Riot's API. The key is only ever sent to Riot, and never logged."""

import time
from dataclasses import dataclass
from datetime import timedelta
from urllib.parse import quote

import httpx
from sqlalchemy import func, update
from sqlalchemy.dialects.postgresql import insert

from synergy.config import get_settings
from synergy.db import get_engine
from synergy.models import RiotPace

# A personal key allows 100 requests every 2 minutes, counted for each server separately.
PACE = timedelta(seconds=1.25)
# Riot accounts are the same everywhere. Asia is the closest place to ask from SEA.
ACCOUNTS, MATCHES = "asia", "sea"
transport: httpx.BaseTransport | None = None  # tests put a pretend Riot here


class Unanswered(Exception):
    """Riot couldn't say: no key, a refused key, too many requests or no connection."""


class Misunderstood(Exception):
    """Riot can't read the request. Mostly an account ID that belongs to another key."""


@dataclass
class Account:
    puuid: str | None
    name: str
    tag: str


def split(riot_id: str) -> tuple[str, str]:
    name, _, tag = (part.strip() for part in riot_id.partition("#"))
    # Vowel and tone marks in Thai and similar scripts aren't "letters", so only refuse
    # what can't be in a tag.
    tag_ok = 3 <= len(tag) <= 5 and not any(c.isspace() or c in "#/?&%" for c in tag)
    if not (3 <= len(name) <= 16 and name.isprintable() and tag_ok and tag.isprintable()):
        raise ValueError("A Riot ID looks like Name#TAG. Copy it from the Riot client.")
    return name, tag


def take_turn(server: str, patience: float) -> float:
    """Books the next free moment and says how many seconds away it is."""
    clock = func.clock_timestamp()
    book = (
        insert(RiotPace)
        .values(server=server, next_at=clock + PACE)
        .on_conflict_do_update(
            index_elements=[RiotPace.server],
            set_={"next_at": func.greatest(RiotPace.next_at, clock) + PACE},
            where=RiotPace.next_at <= clock + timedelta(seconds=patience),
        )
        .returning(func.extract("epoch", RiotPace.next_at - PACE - clock))
    )
    with get_engine().begin() as db:
        wait = db.scalar(book)
    if wait is None:
        raise Unanswered("busy")
    return max(0.0, float(wait))


def hold(server: str, seconds: float) -> None:
    """Riot said to wait, so everybody waits."""
    until = func.clock_timestamp() + timedelta(seconds=seconds)
    with get_engine().begin() as db:
        db.execute(
            insert(RiotPace)
            .values(server=server, next_at=until)
            .on_conflict_do_update(
                index_elements=[RiotPace.server],
                set_={"next_at": func.greatest(RiotPace.next_at, until)},
            )
        )


def note(server: str, problem: str | None) -> None:
    """Remembers how the last request went, so the app can say why games stopped arriving."""
    with get_engine().begin() as db:
        db.execute(
            update(RiotPace)
            .where(RiotPace.server == server, RiotPace.problem.is_distinct_from(problem))
            .values(problem=problem)
        )


def get(server: str, path: str, patience: float, tries: int = 1, **query) -> dict | list | None:
    """One answer from Riot, or None if there is nothing there."""
    key = get_settings().riot_api_key.get_secret_value().strip()
    if not key:
        raise Unanswered("no key")
    url = f"https://{server}.api.riotgames.com{path}"
    problem = "no answer"
    for _ in range(tries):
        time.sleep(take_turn(server, patience))
        try:
            with httpx.Client(transport=transport, timeout=5 if tries == 1 else 30) as client:
                answer = client.get(url, params=query or None, headers={"X-Riot-Token": key})
            if answer.status_code == 404:
                note(server, None)
                return None
            if answer.status_code == 400:
                raise Misunderstood
            if answer.is_success:
                found = answer.json()
                note(server, None)
                return found
        except (httpx.HTTPError, UnicodeEncodeError, ValueError) as error:
            problem = type(error).__name__
            continue
        problem = f"status {answer.status_code}"
        if answer.status_code in (401, 403):
            break
        if answer.status_code == 429:
            seconds = answer.headers.get("Retry-After", "")
            hold(server, int(seconds) if seconds.isdigit() else 10)
    if problem != "status 429":  # waiting for a turn is normal
        note(server, "refused" if problem in ("status 401", "status 403") else "down")
    raise Unanswered(problem)


def find_account(name: str, tag: str, patience: float = 3) -> Account | None:
    """The account with this Riot ID, or None if Riot says there isn't one."""
    path = f"/riot/account/v1/accounts/by-riot-id/{quote(name, safe='')}/{quote(tag, safe='')}"
    try:
        found = get(ACCOUNTS, path, patience)
        if found is None:
            return None
        return Account(found["puuid"], found.get("gameName") or name, found.get("tagLine") or tag)
    except (KeyError, Misunderstood) as error:
        raise Unanswered from error
