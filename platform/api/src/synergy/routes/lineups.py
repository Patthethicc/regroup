"""How the people in a group play together, and how they do in Solo Queue."""

import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy import facts
from synergy.analysis.review import VERSION
from synergy.analysis.together import together
from synergy.db import get_db
from synergy.games import confirmed
from synergy.models import GroupMatch, Match, MatchPlayer, Membership, SoloGame
from synergy.reviews import ready_games, sides
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/lineups", tags=["lineups"])
ENOUGH = 5  # games in one role, in both places, before they are compared
NUMBERS = (
    ("CS a minute", "{:.1f}"),
    ("Deaths a game", "{:.1f}"),
    ("In on kills", "{:.0f}%"),
    ("Gold a minute", "{:.0f}"),
)
seen: dict[uuid.UUID, tuple[tuple, dict]] = {}  # the last answer for each group


class Compared(BaseModel):
    label: str
    flex: str
    solo: str


class Solo(BaseModel):
    person: uuid.UUID
    seat: int | None  # the role they play most here, if they have enough games in both places
    flex_games: int
    solo_games: int
    numbers: list[Compared]
    # What they play in Solo Queue: champion, games, wins, and games on it with the group
    champions: list[tuple[str, int, int, int]]


def average(rows: list[tuple]) -> list[float]:
    """Each row is kills, deaths, assists, cs, gold, team kills, seconds."""
    n, minutes = len(rows), sum(r[6] for r in rows) / 60
    return [
        sum(r[3] for r in rows) / minutes,
        sum(r[1] for r in rows) / n,
        100 * sum(r[0] + r[2] for r in rows) / max(1, sum(r[5] for r in rows)),
        sum(r[4] for r in rows) / minutes,
    ]


def compare(flex: list[tuple], solo: list[tuple]) -> dict:
    """Each row is seat, champion, won and then what average() reads."""
    seats, played = defaultdict(list), defaultdict(int)
    for row in flex:
        seats[row[0]].append(row[3:])
        played[row[1]] += 1
    seat = max(seats, key=lambda s: len(seats[s]), default=None)
    here = seats[seat] if seat is not None else []
    there = [r[3:] for r in solo if r[0] == seat]
    champions: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for _, name, won, *_ in solo:
        champions[name][0] += 1
        champions[name][1] += won
    enough = min(len(here), len(there)) >= ENOUGH
    return {
        "seat": seat if enough else None,
        "flex_games": len(here),
        "solo_games": len(there),
        "numbers": [
            {"label": label, "flex": form.format(a), "solo": form.format(b)}
            for (label, form), a, b in zip(NUMBERS, average(here), average(there), strict=True)
        ]
        if enough
        else [],
        "champions": [
            (name, n, won, played[name])
            for name, (n, won) in sorted(champions.items(), key=lambda c: (-c[1][0], c[0]))
        ],
    }


@router.get("")
def show_lineups(member: Membership = Depends(group_member()), db: Session = Depends(get_db)):
    people = confirmed(db, member.group_id)
    key = (VERSION, tuple(sorted(db.scalars(ready_games(member.group_id)))), tuple(sorted(people)))
    kept = seen.get(member.group_id)
    if not kept or kept[0] != key:
        made = together(list(sides(db, member.group_id, people).values()))
        seen[member.group_id] = kept = (key, made)
    return {**kept[1], "patch": facts.patch(db)}


@router.get("/solo")
def show_solo(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> list[Solo]:
    people = confirmed(db, member.group_id)
    ours = db.scalars(
        select(Match.id)
        .join(GroupMatch)
        .where(
            GroupMatch.group_id == member.group_id,
            GroupMatch.blue.is_not(None),
            Match.state == "ready",
        )
    ).all()
    flex, team_kills = defaultdict(list), defaultdict(int)
    rows = db.execute(
        select(MatchPlayer, Match.seconds, Match.blue_won)
        .join(Match, Match.id == MatchPlayer.match_id)
        .where(MatchPlayer.match_id.in_(ours))
    ).all()
    for p, _, _ in rows:
        team_kills[p.match_id, p.slot <= 5] += p.kills
    for p, seconds, blue_won in rows:
        if p.puuid in people:
            blue = p.slot <= 5
            stats = (p.kills, p.deaths, p.assists, p.cs, p.gold, team_kills[p.match_id, blue])
            seat = (p.slot - 1) % 5
            flex[people[p.puuid].id].append((seat, p.champion, blue_won == blue, *stats, seconds))
    solo = defaultdict(list)
    for g in db.scalars(
        select(SoloGame).where(SoloGame.puuid.in_(people), SoloGame.seat.is_not(None))
    ):
        stats = (g.kills, g.deaths, g.assists, g.cs, g.gold, g.team_kills, g.seconds)
        solo[g.user_id].append((g.seat, g.champion, g.won, *stats))
    found = [
        Solo(person=person, **compare(flex[person], solo[person]))
        for person in {u.id for u in people.values()}
        if solo[person]
    ]
    return sorted(found, key=lambda s: (-s.flex_games, str(s.person)))
