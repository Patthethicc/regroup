"""Practice goals: pick one habit, play 20 games, get one verdict."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy.analysis import practice
from synergy.db import get_db
from synergy.games import confirmed
from synergy.models import Goal, Group, Membership, Role, now
from synergy.reviews import sides
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/practice", tags=["practice"])
coach = group_member(Role.COACH)


class NewGoal(BaseModel):
    habit: Literal[tuple(practice.HABITS)]


class Habit(BaseModel):
    key: str
    name: str
    tip: str
    games: int  # that can count towards a baseline


class GoalOut(BaseModel):
    name: str
    tip: str
    better: Literal["higher", "lower"]
    started: float
    ended: float | None
    played: int
    of: int
    now: str
    target: str
    level: str | None
    verdict: Literal["improved", "worse", "no clear change"] | None
    # How far from the players' own usual, and the range it probably lies in.
    change: float | None
    low: float | None
    high: float | None


class Practice(BaseModel):
    needed: int
    habits: list[Habit]
    goal: GoalOut | None
    past: list[GoalOut]


def played(db: Session, group_id: uuid.UUID) -> list[dict]:
    """The group's games, oldest first. Players go by puuid, which stays the same when a friend
    signs in and takes over the place that was held for them."""
    people = confirmed(db, group_id)
    names = {str(u.id): puuid for puuid, u in people.items()}
    games = list(sides(db, group_id, people).values())
    for g in games:
        g["info"]["names"] = [names.get(n, n) for n in g["info"]["names"]]
    return games


def show(found: dict, ended: float | None = None) -> GoalOut:
    form = found["format"].format
    return GoalOut(
        **{k: found.get(k) for k in ("name", "tip", "better", "started", "played", "verdict")},
        **{k: found.get(k) for k in ("change", "low", "high")},
        ended=ended,
        of=found["practice_games"],
        now=form(found["now"]),
        target=form(found["target"]),
        level=None if found["level"] is None else form(found["level"]),
    )


def current(db: Session, group_id: uuid.UUID) -> Goal | None:
    return db.scalar(select(Goal).where(Goal.group_id == group_id, Goal.ended_at.is_(None)))


def finish(goal: Goal, games: list[dict]) -> None:
    goal.result = practice.progress(goal.rule, goal.base, games)
    goal.ended_at = now()


@router.get("")
def show_practice(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> Practice:
    games, goal = played(db, member.group_id), current(db, member.group_id)
    past = db.scalars(
        select(Goal)
        .where(Goal.group_id == member.group_id, Goal.ended_at.is_not(None))
        .order_by(Goal.ended_at.desc())
        .limit(20)
    )
    return Practice(
        needed=practice.BASE,
        habits=[
            Habit(key=k, name=h[0], tip=h[4], games=sum(bool(practice.rows(g, k)) for g in games))
            for k, h in practice.HABITS.items()
        ],
        goal=show(practice.progress(goal.rule, goal.base, games)) if goal else None,
        past=[show(g.result, g.ended_at.timestamp() * 1000) for g in past],
    )


@router.post("", status_code=201)
def start_goal(
    body: NewGoal, member: Membership = Depends(coach), db: Session = Depends(get_db)
) -> GoalOut:
    """Freezes today's number. A goal that is still running ends first."""
    db.execute(select(Group.id).where(Group.id == member.group_id).with_for_update())
    games, began = played(db, member.group_id), now()
    try:
        rule, base = practice.freeze(games, body.habit, began.timestamp() * 1000)
    except ValueError as error:
        raise HTTPException(409, f"This needs {practice.BASE} games first") from error
    if goal := current(db, member.group_id):
        finish(goal, games)
        db.flush()
    db.add(Goal(group_id=member.group_id, rule=rule, base=base, started_at=began))
    db.commit()
    return show(practice.progress(rule, base, games))


@router.delete("", status_code=204)
def end_goal(member: Membership = Depends(coach), db: Session = Depends(get_db)) -> None:
    db.execute(select(Group.id).where(Group.id == member.group_id).with_for_update())
    if goal := current(db, member.group_id):
        finish(goal, played(db, member.group_id))
        db.commit()
