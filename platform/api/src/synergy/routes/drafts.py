"""The draft page: champion tables, what each member plays, and saved practice drafts."""

import uuid
from datetime import date, datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import Integer, case, cast, func, select
from sqlalchemy.orm import Session, joinedload

from synergy import china, facts
from synergy.analysis.champions import spelled
from synergy.collect import ENOUGH, held
from synergy.db import get_db
from synergy.games import confirmed, unpack
from synergy.models import (
    Draft,
    DraftTables,
    Group,
    GroupMatch,
    Match,
    MatchPlayer,
    Membership,
    Role,
)
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/drafts", tags=["drafts"])
MOST = 100

# The draft model says adc where the rest of the app says bot.
Seat = Literal["top", "jungle", "mid", "adc", "support"]
SEATS = ("top", "jungle", "mid", "adc", "support")
Champion = Annotated[str, StringConstraints(pattern=r"^[A-Za-z]{2,30}$")]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Enemy(Strict):
    champion: Champion
    role: Seat | None = None


def five(kind):
    return Annotated[list[kind | None], Field(min_length=5, max_length=5)]


class Bans(Strict):
    ours: five(Champion)
    theirs: five(Champion)


class Board(Strict):
    side: Literal["blue", "red"]
    players: dict[Seat, uuid.UUID | None]
    ours: dict[Seat, Champion]
    theirs: five(Enemy)
    bans: Bans
    order: Annotated[list[Seat], Field(max_length=5)]


class NewDraft(Strict):
    name: Name
    board: Board


class DraftOut(BaseModel):
    id: uuid.UUID
    name: str
    author: str | None
    created_at: datetime
    can_delete: bool
    board: Board


class Played(BaseModel):
    champion: str
    role: Seat
    games: int
    wins: int
    last: str


class China(BaseModel):
    """The super server's champions, and who they do best and worst against in all of China."""

    day: date
    patch: str
    rows: list[dict]
    lanes: dict[str, dict]


class DraftPage(BaseModel):
    collected: int
    needed: int
    live: str  # the newest patch, which the tables may be behind
    tables: dict | None  # what the draft model reads. Empty until there are enough games
    players: dict[uuid.UUID, list[Played]]
    drafts: list[DraftOut]
    china: China | None


def show(draft: Draft, member: Membership) -> DraftOut:
    return DraftOut(
        id=draft.id,
        name=draft.name,
        author=draft.author.name if draft.author else None,
        created_at=draft.created_at,
        can_delete=draft.author_id == member.user_id or member.role in (Role.COACH, Role.OWNER),
        board=draft.board,
    )


def champions_played(db: Session, group_id: uuid.UUID) -> dict[uuid.UUID, list[Played]]:
    """Only from this group's games, so no group learns about another one."""
    people = confirmed(db, group_id)
    won = case((MatchPlayer.slot <= 5, Match.blue_won), else_=~Match.blue_won)
    seat = (MatchPlayer.slot - 1) % 5
    found = db.execute(
        select(
            MatchPlayer.puuid,
            MatchPlayer.champion,
            seat,
            func.count(),
            func.sum(cast(won, Integer)),
            func.max(Match.played_at),
        )
        .join(Match, Match.id == MatchPlayer.match_id)
        .join(GroupMatch, GroupMatch.match_id == Match.id)
        .where(
            GroupMatch.group_id == group_id,
            GroupMatch.blue == (MatchPlayer.slot <= 5),
            Match.state == "ready",
            MatchPlayer.puuid.in_(people),
        )
        .group_by(MatchPlayer.puuid, MatchPlayer.champion, seat)
        .order_by(func.count().desc(), MatchPlayer.champion)
    )
    out: dict[uuid.UUID, list[Played]] = {u.id: [] for u in people.values()}
    for puuid, champion, role, games, wins, last in found:
        rows, day = out[people[puuid].id], last.date().isoformat()
        name, seat = spelled(champion), SEATS[role]
        same = next((r for r in rows if (r.champion, r.role) == (name, seat)), None)
        if same:  # on another account of theirs
            same.games, same.wins = same.games + games, same.wins + wins
            same.last = max(same.last, day)
        else:
            rows.append(Played(champion=name, role=seat, games=games, wins=wins, last=day))
    for rows in out.values():
        rows.sort(key=lambda r: (-r.games, r.champion))
    return out


@router.get("")
def show_drafts(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> DraftPage:
    made, seen = db.get(DraftTables, 1), china.current(db)
    saved = db.scalars(
        select(Draft)
        .where(Draft.group_id == member.group_id)
        .options(joinedload(Draft.author))
        .order_by(Draft.created_at.desc())
    )
    return DraftPage(
        collected=held(db),
        needed=ENOUGH,
        live=facts.patch(db),
        tables=unpack(made.data) if made and made.games >= ENOUGH else None,
        players=champions_played(db, member.group_id),
        drafts=[show(d, member) for d in saved],
        china=China(day=seen.day, patch=seen.patch, **seen.data) if seen else None,
    )


@router.post("", status_code=201)
def save_draft(
    body: NewDraft,
    member: Membership = Depends(group_member(Role.PLAYER)),
    db: Session = Depends(get_db),
) -> DraftOut:
    db.execute(select(Group.id).where(Group.id == member.group_id).with_for_update())
    saved = select(func.count()).select_from(Draft).where(Draft.group_id == member.group_id)
    if db.scalar(saved) >= MOST:
        raise HTTPException(409, f"A group can keep {MOST} drafts. Delete one first.")
    draft = Draft(
        group_id=member.group_id,
        author_id=member.user_id,
        name=body.name,
        board=body.board.model_dump(mode="json"),
    )
    db.add(draft)
    db.commit()
    return show(draft, member)


@router.delete("/{draft_id}", status_code=204)
def delete_draft(
    draft_id: uuid.UUID,
    member: Membership = Depends(group_member(Role.PLAYER)),
    db: Session = Depends(get_db),
) -> None:
    draft = db.get(Draft, draft_id)
    if not draft or draft.group_id != member.group_id:
        raise HTTPException(404, "Not found")
    if not show(draft, member).can_delete:
        raise HTTPException(403, "Only whoever saved it or a coach can delete it")
    db.delete(draft)
    db.commit()
