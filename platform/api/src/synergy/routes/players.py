"""One person's Ranked Flex games with the group: how they do, on what, and lately."""

import uuid
from collections import Counter, defaultdict
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy.analysis.champions import measured, spelled
from synergy.analysis.review import champion
from synergy.db import get_db
from synergy.games import confirmed, unpack
from synergy.models import DraftTables, GroupMatch, Match, MatchPlayer, Membership, Position
from synergy.reviews import RANKED, SUPPORT
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/players", tags=["players"])
LANES = list(Position)
LATELY = 10  # games. Shown once there are at least as many earlier ones to compare with.
SHOWN = ("cs", "deaths", "part", "gold")


class Listed(BaseModel):
    id: uuid.UUID
    name: str
    position: Position  # the one they play most here
    champion: str
    games: int
    wins: int


class Played(BaseModel):
    id: str
    played_at: datetime
    patch: str
    won: bool
    reviewed: bool
    minutes: int
    position: Position
    champion: str
    champion_name: str
    kills: int
    deaths: int
    assists: int
    cs: float  # a minute
    part: float  # percent of the team's kills


class OnChampion(BaseModel):
    champion: str
    champion_name: str
    games: int
    wins: int
    average: tuple[float, float, float]  # kills, deaths, assists
    cs: float


class Number(BaseModel):
    label: str
    all: str
    lately: str | None
    ranked: str | None  # the middle ranked player in the same role


class Player(BaseModel):
    id: uuid.UUID
    name: str
    games: int
    wins: int
    average: tuple[float, float, float]
    roles: list[tuple[Position, int, int]]  # games and wins, most played first
    position: Position | None
    counted: int  # games in that role, which `numbers` come from
    numbers: list[Number]
    champions: list[OnChampion]
    played: list[Played]  # newest first


def games_of(db: Session, group_id: uuid.UUID, people: dict) -> dict[uuid.UUID, list[dict]]:
    """Every game of each person, newest first."""
    rows = db.execute(
        select(
            GroupMatch.blue,
            Match.id,
            Match.played_at,
            Match.patch,
            Match.seconds,
            Match.blue_won,
            Match.facts.is_not(None).label("reviewed"),
        )
        .join(Match)
        .where(GroupMatch.group_id == group_id, GroupMatch.blue.is_not(None))
        .where(Match.state == "ready")
        .order_by(Match.played_at.desc(), Match.id)
    ).all()
    five: dict[str, list[MatchPlayer]] = defaultdict(list)
    ours = {r.id: r.blue for r in rows}
    for p in db.scalars(
        select(MatchPlayer).where(MatchPlayer.match_id.in_(ours)).order_by(MatchPlayer.slot)
    ):
        if (p.slot <= 5) == ours[p.match_id]:
            five[p.match_id].append(p)
    out = defaultdict(list)
    for r in rows:
        # Vision isn't kept outside the review, and isn't shown here.
        team = [[p.kills, p.deaths, p.assists, p.cs, p.gold, 0] for p in five[r.id]]
        for seat, p in enumerate(five[r.id]):
            if p.puuid in people:
                out[people[p.puuid].id].append(
                    {"game": r, "p": p, "seat": seat, **measured(r.seconds, seat, team)}
                )
    return out


def average(games: list[dict]) -> tuple[float, float, float]:
    return tuple(
        round(sum(getattr(g["p"], k) for g in games) / max(1, len(games)), 1)
        for k in ("kills", "deaths", "assists")
    )


def mean(games: list[dict], key: str) -> float:
    return sum(g[key] for g in games) / len(games)


def won(games: list[dict]) -> int:
    return sum(g["game"].blue_won == g["game"].blue for g in games)


@router.get("")
def list_players(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> list[Listed]:
    people = confirmed(db, member.group_id)
    names = {u.id: u.name for u in people.values()}
    found = [
        Listed(
            id=person,
            name=names[person],
            position=LANES[Counter(g["seat"] for g in games).most_common(1)[0][0]],
            champion=spelled(Counter(g["p"].champion for g in games).most_common(1)[0][0]),
            games=len(games),
            wins=won(games),
        )
        for person, games in games_of(db, member.group_id, people).items()
    ]
    return sorted(found, key=lambda p: (-p.games, p.name))


@router.get("/{person_id}")
def show_player(
    person_id: uuid.UUID,
    member: Membership = Depends(group_member()),
    db: Session = Depends(get_db),
) -> Player:
    them = db.scalar(
        select(Membership).where(
            Membership.group_id == member.group_id, Membership.user_id == person_id
        )
    )
    if not them:
        raise HTTPException(404, "There is no such player in this group")
    games = games_of(db, member.group_id, confirmed(db, member.group_id)).get(person_id, [])
    seats, on = defaultdict(list), defaultdict(list)
    for g in games:
        seats[g["seat"]].append(g)
        on[spelled(g["p"].champion)].append(g)
    roles = sorted(seats.items(), key=lambda s: (-len(s[1]), s[0]))
    seat, most = roles[0] if roles else (None, [])
    made = db.get(DraftTables, 1)
    others = unpack(made.data).get("usual", {}).get(str(seat)) if made else None
    numbers = []
    for key in SHOWN if most else ():
        if key == "cs" and seat == SUPPORT:
            continue  # they aren't there to farm
        label, form, _ = RANKED[key]
        lately = mean(most[:LATELY], key) if len(most) >= 2 * LATELY else None
        numbers.append(
            Number(
                label=label,
                all=form.format(mean(most, key)),
                lately=None if lately is None else form.format(lately),
                ranked=form.format(others[key][10]) if others else None,
            )
        )
    return Player(
        id=person_id,
        name=them.user.name,
        games=len(games),
        wins=won(games),
        average=average(games),
        roles=[(LANES[s], len(g), won(g)) for s, g in roles],
        position=None if seat is None else LANES[seat],
        counted=len(most),
        numbers=numbers,
        champions=[
            OnChampion(
                champion=c,
                champion_name=champion(c),
                games=len(g),
                wins=won(g),
                average=average(g),
                cs=round(mean(g, "cs"), 1),
            )
            for c, g in sorted(on.items(), key=lambda c: (-len(c[1]), c[0]))
        ],
        played=[
            Played(
                id=g["game"].id,
                played_at=g["game"].played_at,
                patch=g["game"].patch,
                won=g["game"].blue_won == g["game"].blue,
                reviewed=g["game"].reviewed,
                minutes=round(g["game"].seconds / 60),
                position=LANES[g["seat"]],
                champion=spelled(g["p"].champion),
                champion_name=champion(g["p"].champion),
                kills=g["p"].kills,
                deaths=g["p"].deaths,
                assists=g["p"].assists,
                cs=round(g["cs"], 1),
                part=round(100 * g["part"]),
            )
            for g in games
        ],
    )
