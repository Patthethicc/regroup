"""The games a group played together."""

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, selectinload

from synergy import jobs
from synergy.analysis.champions import spelled
from synergy.config import get_settings
from synergy.db import get_db
from synergy.games import TOGETHER, confirmed
from synergy.models import Group, GroupMatch, Match, Membership, Position, RiotPace, Role, now
from synergy.reviews import review_of, trends_of
from synergy.riot import MATCHES
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/games", tags=["games"])
LANES = list(Position)
trend_router = APIRouter(prefix="/groups/{group_id}/trends", tags=["games"])
AGAIN = timedelta(minutes=1)
GIVE_UP = timedelta(minutes=15)  # the worker isn't running


class GamePlayer(BaseModel):
    position: Position
    champion: str
    member: str | None  # empty for somebody outside the group: strangers aren't named


class GameOut(BaseModel):
    id: str
    won: bool
    played_at: datetime
    minutes: int
    reviewed: bool
    patch: str
    kills: int
    deaths: int
    star: str | None  # the champion of our player with the most kills, for the picture
    players: list[GamePlayer]


class Games(BaseModel):
    checking: bool
    checked_at: datetime | None
    waiting: int
    confirmed: int
    needed: int
    streak: int  # wins in a row up to the newest game
    best_streak: int
    riot_problem: str | None  # "no key", "refused" or "down"
    games: list[GameOut]


@router.get("")
def list_games(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> Games:
    group = db.get_one(Group, member.group_id)
    people = confirmed(db, group.id)
    mine = select(GroupMatch).join(Match).where(GroupMatch.group_id == group.id)
    played = db.scalars(
        mine.where(GroupMatch.blue.is_not(None))
        .options(joinedload(GroupMatch.match).options(selectinload(Match.players)))
        .order_by(Match.played_at.desc())
    )
    reviewed = set(
        db.scalars(
            select(GroupMatch.match_id)
            .join(Match)
            .where(GroupMatch.group_id == group.id, Match.facts.is_not(None))
        )
    )
    listed = [show(g, people, reviewed) for g in played]
    runs = streaks([g.won for g in listed])
    waiting = select(func.count()).select_from(mine.where(Match.state == "waiting").subquery())
    asked, checked = group.check_asked_at, group.checked_at
    return Games(
        checking=bool(asked and (not checked or asked > checked) and asked > now() - GIVE_UP),
        checked_at=checked,
        waiting=db.scalar(waiting),
        confirmed=len({u.id for u in people.values()}),
        needed=TOGETHER,
        streak=runs[0],
        best_streak=max(runs),
        riot_problem="no key"
        if not get_settings().riot_api_key.get_secret_value().strip()
        else db.scalar(select(RiotPace.problem).where(RiotPace.server == MATCHES)),
        games=listed,
    )


def streaks(won: list[bool]) -> list[int]:
    """The lengths of the runs of wins, newest first. The first is 0 after a loss."""
    runs = [0]
    for win in won:
        if win:
            runs[-1] += 1
        else:
            runs.append(0)
    return runs


def show(played: GroupMatch, people: dict, reviewed: set[str]) -> GameOut:
    match = played.match
    ours = [p for p in match.players if (p.slot <= 5) == played.blue]
    known = sorted((p for p in ours if p.puuid in people), key=lambda p: -p.kills)
    return GameOut(
        id=match.id,
        won=match.blue_won == played.blue,
        played_at=match.played_at,
        minutes=round(match.seconds / 60),
        reviewed=match.id in reviewed,
        patch=match.patch,
        kills=sum(p.kills for p in ours),
        deaths=sum(p.deaths for p in ours),
        star=spelled(known[0].champion) if known else None,
        players=[
            GamePlayer(
                position=LANES[(p.slot - 1) % 5],
                champion=p.champion,
                member=people[p.puuid].name if p.puuid in people else None,
            )
            for p in ours
        ],
    )


@router.post("/check", status_code=202)
def check_now(
    member: Membership = Depends(group_member(Role.PLAYER)), db: Session = Depends(get_db)
) -> None:
    """Asks the worker to look for new games, unless it just did."""
    group = db.get_one(Group, member.group_id)
    if group.checked_at and group.checked_at > now() - AGAIN:
        return
    group.check_asked_at = now()
    db.commit()
    jobs.ask("check_group", f"check_group:{group.id}", group_id=str(group.id))


@router.get("/{match_id}")
def show_game(
    match_id: str,
    member: Membership = Depends(group_member()),
    db: Session = Depends(get_db),
) -> dict:
    """The review of one game. Players outside the group stay nameless."""
    found = review_of(db, member.group_id, match_id)
    if not found:
        raise HTTPException(404, "There is no review of that game")
    return found


@trend_router.get("")
def show_trends(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> dict:
    return trends_of(db, member.group_id)
