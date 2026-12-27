"""Teams of five, made from the people in a group."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StringConstraints
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session, selectinload

from synergy.db import get_db
from synergy.models import Group, Membership, Place, Position, Role, Team, User
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/teams", tags=["teams"])
LIMIT = 20
editor = group_member(Role.COACH)


class NewTeam(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=30)]


class TeamOut(BaseModel):
    id: uuid.UUID
    name: str
    places: dict[Position, uuid.UUID]


class Choice(BaseModel):
    member_id: uuid.UUID | None


def show(team: Team) -> TeamOut:
    return TeamOut(id=team.id, name=team.name, places={p.position: p.user_id for p in team.places})


def find(db: Session, group_id: uuid.UUID, team_id: uuid.UUID) -> Team:
    """Locks the team, so two people changing it take turns."""
    team = db.scalar(
        select(Team).where(Team.id == team_id, Team.group_id == group_id).with_for_update()
    )
    if not team:
        raise HTTPException(404, "Team not found")
    return team


@router.get("")
def list_teams(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> list[TeamOut]:
    teams = db.scalars(
        select(Team)
        .where(Team.group_id == member.group_id)
        .options(selectinload(Team.places))
        .order_by(Team.created_at, Team.id)
    )
    return [show(t) for t in teams]


@router.post("", status_code=201)
def create_team(
    body: NewTeam, member: Membership = Depends(editor), db: Session = Depends(get_db)
) -> TeamOut:
    db.execute(select(Group.id).where(Group.id == member.group_id).with_for_update())
    if db.scalar(select(func.count()).where(Team.group_id == member.group_id)) >= LIMIT:
        raise HTTPException(409, f"A group holds {LIMIT} teams. Remove one first.")
    team = Team(group_id=member.group_id, name=body.name)
    db.add(team)
    db.commit()
    return show(team)


@router.put("/{team_id}")
def rename_team(
    team_id: uuid.UUID,
    body: NewTeam,
    member: Membership = Depends(editor),
    db: Session = Depends(get_db),
) -> TeamOut:
    team = find(db, member.group_id, team_id)
    team.name = body.name
    db.commit()
    return show(team)


@router.delete("/{team_id}", status_code=204)
def remove_team(
    team_id: uuid.UUID, member: Membership = Depends(editor), db: Session = Depends(get_db)
) -> None:
    db.delete(find(db, member.group_id, team_id))
    db.commit()


@router.put("/{team_id}/places/{position}", status_code=204)
def fill_place(
    team_id: uuid.UUID,
    position: Position,
    body: Choice,
    member: Membership = Depends(editor),
    db: Session = Depends(get_db),
) -> None:
    """Puts somebody in a position, or empties it. Two people in the same team swap."""
    find(db, member.group_id, team_id)
    if body.member_id:
        person = db.scalar(
            select(User)
            .join(Membership)
            .where(Membership.group_id == member.group_id, User.id == body.member_id)
        )
        if not person:
            raise HTTPException(404, "That person isn't in this group")
        if not person.riot_id:
            raise HTTPException(409, f"{person.name} needs to add their Riot ID first.")
    places = select(Place.position, Place.user_id).where(Place.team_id == team_id)
    now = dict(db.execute(places).tuples().all())
    before = now.pop(position, None)
    old = next((p for p, who in now.items() if who == body.member_id), None)
    changed = {position: body.member_id}
    if old:
        changed[old] = before
    db.execute(delete(Place).where(Place.team_id == team_id, Place.position.in_(changed)))
    db.add_all(
        Place(team_id=team_id, group_id=member.group_id, position=p, user_id=who)
        for p, who in changed.items()
        if who
    )
    db.commit()
