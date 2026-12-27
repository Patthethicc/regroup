"""Links that let someone join a group."""

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import people
from synergy.config import get_settings
from synergy.db import get_db
from synergy.models import Invite, Membership, Role, User, now
from synergy.routes.groups import GroupOut
from synergy.security import current_user, group_member, hash_token, new_token

router = APIRouter(tags=["invites"])
INVITE_LENGTH = timedelta(days=7)


class NewInvite(BaseModel):
    role: Role = Role.PLAYER


class InviteOut(BaseModel):
    url: str
    expires_at: datetime


def find_invite(db: Session, token: str, lock: bool = False) -> Invite | None:
    query = select(Invite).where(Invite.token_hash == hash_token(token), Invite.expires_at > now())
    return db.scalar(query.with_for_update() if lock else query)


@router.post("/groups/{group_id}/invites", status_code=201)
def create_invite(
    body: NewInvite,
    member: Membership = Depends(group_member(Role.OWNER)),
    db: Session = Depends(get_db),
) -> InviteOut:
    token, expires_at = new_token(), now() + INVITE_LENGTH
    db.add(
        Invite(
            token_hash=hash_token(token),
            group_id=member.group_id,
            role=body.role,
            expires_at=expires_at,
        )
    )
    db.commit()
    return InviteOut(url=f"{get_settings().base_url}/invite/{token}", expires_at=expires_at)


@router.post("/invites/{token}/accept")
def accept_invite(
    token: str, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> GroupOut:
    """Works once. Somebody already in the group keeps their role and doesn't use the link up."""
    invite = find_invite(db, token, lock=True)
    if not invite:
        raise HTTPException(404, "This invite has expired or was already used")
    group, role = invite.group, invite.role
    joined = db.scalar(
        insert(Membership)
        .values(group_id=group.id, user_id=user.id, role=role)
        .on_conflict_do_nothing()
        .returning(Membership.user_id)
    )
    if joined:
        db.delete(invite)
        people.claim(db, user)
    else:
        role = db.get_one(Membership, (group.id, user.id)).role
    answer = GroupOut(id=group.id, name=group.name, role=role)
    db.commit()
    return answer
