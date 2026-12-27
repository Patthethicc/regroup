"""Looks up what a Clash team, or an opponent you agreed to play, has been playing.

Never for people met in champion select: Riot hides their names on purpose.
"""

import logging
import uuid
from collections import Counter

from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy import riot
from synergy.analysis.champions import spelled
from synergy.db import get_engine
from synergy.games import LANES, WORKER
from synergy.models import ScoutReport
from synergy.solo import details, ids, line

log = logging.getLogger(__name__)
RANKED, CLASH = 20, 10  # games for each player
CLASH_QUEUE = 700
PLATFORM = "sg2"
MAIN = 4  # games, and a quarter of all of them, before a champion counts as relied on


class NotFound(Exception):
    """Said to the person who asked, as it is."""


def clash_team(puuid: str) -> tuple[str, list[tuple[str, int | None]]]:
    found = riot.get(PLATFORM, f"/lol/clash/v1/players/by-puuid/{puuid}", **WORKER) or []
    team_id = next((p["teamId"] for p in found if p.get("teamId")), None)
    team = team_id and riot.get(PLATFORM, f"/lol/clash/v1/teams/{team_id}", **WORKER)
    if not team:
        raise NotFound("Riot has no Clash team for that player right now.")
    people = [
        (p["puuid"], LANES.index(p["position"]) if p.get("position") in LANES else None)
        for p in team["players"]
    ]
    return team.get("name") or "Clash team", people


def riot_id(puuid: str) -> str:
    path = f"/riot/account/v1/accounts/by-puuid/{puuid}"
    found = riot.get(riot.ACCOUNTS, path, **WORKER) or {}
    return f"{found.get('gameName', 'Unknown')}#{found.get('tagLine', '')}"


def player(puuid: str, name: str, seat: int | None, known: dict) -> dict:
    wanted = {*(ids(puuid, RANKED, type="ranked") or [])}
    wanted |= {*(ids(puuid, CLASH, queue=CLASH_QUEUE) or [])}
    lines = []
    for match_id in sorted(wanted, reverse=True):
        if match_id not in known:
            known[match_id] = details(match_id)
        row = line(known[match_id], puuid)
        if "seat" in row:
            lines.append(row)
    seats = Counter(r["seat"] for r in lines)
    games = Counter(spelled(r["champion"]) for r in lines)
    wins = Counter(spelled(r["champion"]) for r in lines if r["won"])
    return {
        "riot_id": name,
        "seat": seat if seat is not None else seats.most_common(1)[0][0] if seats else None,
        "games": len(lines),
        "wins": sum(wins.values()),
        "seats": seats.most_common(),
        "champions": [[c, n, wins[c]] for c, n in games.most_common()],
        "relies_on": [c for c, n in games.most_common() if n >= max(MAIN, len(lines) / 4)],
    }


def look(asked: dict) -> dict:
    people, team = [], None
    for name in asked["riot_ids"]:
        account = riot.find_account(*riot.split(name), patience=180)
        if not account:
            raise NotFound(f"Riot doesn't know {name}.")
        people.append((account.puuid, f"{account.name}#{account.tag}", None))
    if asked["clash"]:
        team, found = clash_team(people[0][0])
        people = [(p, riot_id(p), seat) for p, seat in found]
    known: dict = {}
    players = [player(p, name, seat, known) for p, name, seat in people]
    # Games any two of them shared, so a team that really plays together shows.
    puuids = {p for p, _, _ in people}
    shared = sum(
        any(
            sum(p["puuid"] in puuids for p in g["info"]["participants"] if p["teamId"] == t) > 1
            for t in (100, 200)
        )
        for g in known.values()
        if g
    )
    players.sort(key=lambda p: (p["seat"] is None, p["seat"]))
    return {"team": team, "players": players, "together": shared}


def run(report_id: uuid.UUID) -> None:
    with Session(get_engine()) as db:
        report = db.get(ScoutReport, report_id)
        if not report or report.state != "waiting":
            return
        asked = report.asked
    result, problem = None, None
    try:
        result = look(asked)
    except NotFound as error:
        problem = str(error)
    except (riot.Unanswered, riot.Misunderstood) as error:
        log.warning("Scouting stopped: %s", type(error).__name__)
        problem = "Riot didn't answer. Try again in a while."
    except Exception as error:
        log.warning("Scouting failed: %s", type(error).__name__)
        problem = "Riot's answer couldn't be read. Try again."
    with Session(get_engine()) as db:
        report = db.scalar(select(ScoutReport).where(ScoutReport.id == report_id).with_for_update())
        if report:  # it may have been deleted in the meantime
            report.state, report.problem = "ready" if result else "failed", problem
            report.result = result
            db.commit()
