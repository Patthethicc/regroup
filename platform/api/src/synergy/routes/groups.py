"""Groups and who is in them."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from synergy import accounts, people, riot
from synergy.db import get_db
from synergy.games import confirmed, unpack
from synergy.models import Group, GroupMatch, Match, MatchPlayer, Membership, Role, User
from synergy.security import current_user, group_member

router = APIRouter(prefix="/groups", tags=["groups"])
LIMIT = 50  # friends added by Riot ID in one group
OFTEN = 5  # games together before somebody is suggested


class NewGroup(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]


class Friend(BaseModel):
    riot_id: str = Field(max_length=60)


class GroupOut(BaseModel):
    id: uuid.UUID
    name: str
    role: Role


class MemberOut(BaseModel):
    id: uuid.UUID
    name: str
    role: Role
    riot_id: str | None
    riot_checked: bool
    you: bool
    joined: bool  # false for somebody added by Riot ID who hasn't signed in


@router.get("")
def list_groups(
    user: User = Depends(current_user), db: Session = Depends(get_db)
) -> list[GroupOut]:
    rows = db.scalars(
        select(Membership)
        .join(Group)
        .where(Membership.user_id == user.id)
        .options(joinedload(Membership.group))
        .order_by(Group.name, Group.id)
    )
    return [GroupOut(id=m.group_id, name=m.group.name, role=m.role) for m in rows]


@router.post("", status_code=201)
def create_group(
    body: NewGroup, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> GroupOut:
    group = Group(name=body.name)
    db.add(group)
    db.flush()
    db.add(Membership(group_id=group.id, user_id=user.id, role=Role.OWNER))
    db.commit()
    return GroupOut(id=group.id, name=group.name, role=Role.OWNER)


@router.get("/{group_id}/members")
def list_members(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> list[MemberOut]:
    rows = db.scalars(
        select(Membership)
        .join(User)
        .where(Membership.group_id == member.group_id)
        .options(joinedload(Membership.user))
        .order_by(User.name, User.id)
    )
    return [
        MemberOut(
            id=m.user_id,
            name=m.user.name,
            role=m.role,
            riot_id=m.user.riot_id,
            riot_checked=m.user.riot_puuid is not None,
            you=m.user_id == member.user_id,
            joined=m.user.discord_id is not None,
        )
        for m in rows
    ]


@router.post("/{group_id}/members", status_code=201)
def add_friend(
    body: Friend,
    member: Membership = Depends(group_member(Role.COACH)),
    db: Session = Depends(get_db),
) -> None:
    """Adds somebody by Riot ID before they sign in. The ID links to their Discord account when
    they join this group and save the same one."""
    try:
        name, tag = riot.split(body.riot_id)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None
    group_id = member.group_id
    held = select(func.count()).where(User.held_by == group_id)
    if db.scalar(held) >= LIMIT:
        raise HTTPException(409, f"A group can hold {LIMIT} people who haven't signed in.")
    db.commit()  # don't hold a transaction open while waiting for Riot
    try:
        account = riot.find_account(name, tag)
    except riot.Unanswered:
        account = riot.Account(None, name, tag)
    if not account:
        raise HTTPException(422, "Riot doesn't know that Riot ID. Check the name and the tag.")
    if people.in_group(db, group_id, account):
        raise HTTPException(409, "That Riot ID is already in this group.")
    try:
        people.hold(db, group_id, account)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "That Riot ID is already in this group.") from None


class Suggestion(BaseModel):
    riot_id: str
    games: int


@router.get("/{group_id}/members/suggestions")
def suggest_friends(
    member: Membership = Depends(group_member(Role.COACH)), db: Session = Depends(get_db)
) -> list[Suggestion]:
    """People who were often on this group's side but aren't in it."""
    known = confirmed(db, member.group_id)
    often = db.execute(
        select(MatchPlayer.puuid, func.count(), func.max(Match.id))
        .join(GroupMatch, GroupMatch.match_id == MatchPlayer.match_id)
        .join(Match, Match.id == MatchPlayer.match_id)
        .where(
            GroupMatch.group_id == member.group_id,
            GroupMatch.blue == (MatchPlayer.slot <= 5),
            MatchPlayer.puuid.not_in(list(known)),
        )
        .group_by(MatchPlayer.puuid)
        .having(func.count() >= OFTEN)
        .order_by(func.count().desc())
        .limit(5)
    ).all()
    out = []
    for puuid, games, match_id in often:
        saved = db.scalar(select(Match.details).where(Match.id == match_id))
        who = next(p for p in unpack(saved)["info"]["participants"] if p["puuid"] == puuid)
        if who.get("riotIdGameName") and who.get("riotIdTagline"):
            riot_id = f"{who['riotIdGameName']}#{who['riotIdTagline']}"
            out.append(Suggestion(riot_id=riot_id, games=games))
    return out


@router.delete("/{group_id}/members/{user_id}", status_code=204)
def remove_member(
    user_id: uuid.UUID,
    member: Membership = Depends(group_member()),
    db: Session = Depends(get_db),
) -> None:
    """Anybody can leave. Coaches remove people who haven't signed in, and owners anybody."""
    if user_id == member.user_id:
        accounts.leave(db, member)
        db.commit()
        return
    gone = db.scalar(
        select(Membership)
        .where(Membership.group_id == member.group_id, Membership.user_id == user_id)
        .options(joinedload(Membership.user))
    )
    held = gone and gone.user.held_by == member.group_id
    if member.role != Role.OWNER and not (member.role == Role.COACH and held):
        raise HTTPException(403, "Only an owner can remove somebody who has signed in")
    if not gone:
        raise HTTPException(404, "Nobody here with that ID")
    if gone.role == Role.OWNER:
        raise HTTPException(409, "An owner can only leave by themselves")
    db.delete(gone.user if held else gone)
    db.commit()
