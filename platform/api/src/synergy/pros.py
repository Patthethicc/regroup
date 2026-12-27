"""Professional games from Leaguepedia's public API: what pros build and how each one plays.

Leaguepedia is CC BY-SA 3.0, so pages that show this name it and link to it. Read once a week, one
request at a time. Only totals are kept.
"""

import logging
import time
from collections import Counter
from datetime import timedelta
from html import unescape

import httpx
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import facts
from synergy.analysis.champions import spelled
from synergy.analysis.twins import leaning
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.games import pack, unpack
from synergy.models import ProTables, now

log = logging.getLogger(__name__)
SITE = "https://lol.fandom.com"
FRESH, AGAIN = timedelta(days=7), timedelta(hours=6)
BACK = timedelta(days=365)
PAGE, PAUSE, TRIES = 500, 2.0, 8  # rows in an answer; seconds between questions
FEWEST = 5  # games on a champion in a role before builds are shown
SEATS = {"Top": 0, "Jungle": 1, "Mid": 2, "Bot": 3, "Support": 4}
FIELDS = {
    "game": "S.GameId",
    "player": "S.Link",
    "team": "S.Team",
    "champion": "S.Champion",
    "role": "S.Role",
    "kills": "S.Kills",
    "deaths": "S.Deaths",
    "assists": "S.Assists",
    "cs": "S.CS",
    "vision": "S.VisionScore",
    "team_kills": "S.TeamKills",
    "items": "S.Items",
    "rune": "S.KeystoneRune",
    "won": "S.PlayerWin",
    "minutes": "G.Gamelength_Number",
    "league": "T.League",
}
transport: httpx.BaseTransport | None = None  # tests put a pretend site here


class Refused(Exception):
    pass


def ask(site: httpx.Client, since: str, offset: int) -> list[dict]:
    query = {
        "action": "cargoquery",
        "format": "json",
        "formatversion": "2",
        "limit": PAGE,
        "offset": offset,
        "tables": "ScoreboardPlayers=S,ScoreboardGames=G,Tournaments=T",
        "join_on": "S.GameId=G.GameId,S.OverviewPage=T.OverviewPage",
        "fields": ",".join(f"{field}={name}" for name, field in FIELDS.items()),
        "where": f"S.DateTime_UTC>='{since}' AND T.TournamentLevel='Primary'",
        "order_by": "S.DateTime_UTC,S.GameId,S.Link",
    }
    for turn in range(TRIES):
        answer = site.get("/api.php", params=query).raise_for_status().json()
        if "error" not in answer:
            return [r["title"] for r in answer["cargoquery"]]
        if answer["error"].get("code") != "ratelimited":
            raise Refused(answer["error"].get("code"))
        time.sleep(30 * (turn + 1))
    raise Refused("ratelimited")


def number(text: str | None) -> float | None:
    try:
        return float(text)
    except TypeError, ValueError:
        return None


def count(rows: list[dict], known: dict) -> dict:
    """`rows` are Leaguepedia's, oldest first. `known` is facts.current()."""
    keys = {c["name"].lower(): spelled(key) for key, c in known["champions"].items()}
    finished = set(known["items"].values())
    levels: dict[tuple[str, int], list] = {}
    players: dict[tuple[str, int], dict] = {}
    builds: dict[str, dict] = {}
    for r in rows:
        r = {k: unescape(v) if isinstance(v, str) else v for k, v in r.items()}
        champion, seat = keys.get((r["champion"] or "").lower()), SEATS.get(r["role"])
        minutes = number(r["minutes"])
        kills, deaths, assists = (number(r[k]) for k in ("kills", "deaths", "assists"))
        if champion is None or seat is None or not minutes or not r["player"]:
            continue
        who = (r["player"], seat)
        if None not in (kills, deaths, assists):
            cs, vision, team = (number(r[k]) for k in ("cs", "vision", "team_kills"))
            style = {
                "deaths": deaths,
                "share": 100 * (kills + assists) / max(1, team) if team is not None else None,
                "cs": cs / minutes if cs is not None else None,
                "vision": vision / minutes if vision else None,
            }
            levels.setdefault((r["league"], seat), []).append((r["player"], style))
        p = players.setdefault(who, {"champions": Counter()})
        p["team"] = r["team"]  # the newest
        p["champions"][champion] += 1
        b = builds.setdefault(
            f"{champion}|{seat}",
            {"games": 0, "wins": 0, "runes": Counter(), "items": Counter(), "by": Counter()},
        )
        b["games"] += 1
        b["wins"] += r["won"] == "Yes"
        b["runes"].update([r["rune"]] if r["rune"] else [])
        b["items"].update({i for i in (r["items"] or "").split(";") if i in finished})
        b["by"][called(r["player"])] += 1

    # Each league is its own level. Someone in two of them gets the average, by games.
    style: dict[tuple[str, int], list] = {}
    for (_, seat), seen in levels.items():
        for name, (games, lean) in leaning(seen, seat).items():
            style.setdefault((name, seat), []).append((games, lean))
    found = []
    for (name, seat), p in players.items():
        all_ = style.get((name, seat), [])
        total = {}
        for k in {k for _, lean in all_ for k in lean}:
            have = [(n, lean[k]) for n, lean in all_ if k in lean]
            total[k] = round(sum(n * v for n, v in have) / sum(n for n, _ in have), 3)
        found.append(
            {
                "name": called(name),
                "seat": seat,
                "team": p["team"],
                "games": sum(p["champions"].values()),
                "style": total,
                "champions": dict(p["champions"]),
            }
        )
    return {
        "players": found,
        "builds": {
            key: {
                "games": b["games"],
                "wins": b["wins"],
                **{k: b[k].most_common(n) for k, n in (("runes", 2), ("items", 6), ("by", 3))},
            }
            for key, b in builds.items()
            if b["games"] >= FEWEST
        },
    }


def called(link: str) -> str:
    """Leaguepedia adds a real name where two players share one: "Knight (Zhuo Ding)"."""
    return link.split(" (")[0]


def refresh() -> None:
    """Reads the last year again once a week."""
    if not get_settings().pro_data:
        return
    with Session(get_engine()) as db:
        have, known = db.get(ProTables, 1), facts.current(db)
        if not known or (have and have.checked_at > now() - FRESH):
            return
        db.commit()
    since, rows = f"{now() - BACK:%Y-%m-%d}", []
    try:
        with httpx.Client(
            transport=transport,
            timeout=60,
            base_url=SITE,
            headers={"User-Agent": "Mozilla/5.0 (team review, reads once a week)"},
        ) as site:
            while True:
                got = ask(site, since, len(rows))
                rows += got
                if len(got) < PAGE:
                    break
                time.sleep(PAUSE)
        made = {"games": len({r["game"] for r in rows}), "data": pack(count(rows, known))}
    except (Refused, httpx.HTTPError, KeyError, TypeError, ValueError) as error:
        log.warning("No new pro games: %s %s", type(error).__name__, str(error)[:100])
        with Session(get_engine()) as db:  # what we have stays, and it tries again in a while
            if have := db.get(ProTables, 1):
                have.checked_at = now() - FRESH + AGAIN
                db.commit()
        return
    if not rows:
        return
    made["checked_at"] = now()
    with Session(get_engine()) as db:
        db.execute(
            insert(ProTables)
            .values(id=1, **made)
            .on_conflict_do_update(index_elements=[ProTables.id], set_=made)
        )
        db.commit()
    log.info("Read %s pro games", made["games"])


def current(db: Session) -> dict:
    row = db.get(ProTables, 1)
    return {**unpack(row.data), "games": row.games} if row else {"players": [], "builds": {}}
