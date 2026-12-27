"""Links that show one review to anybody who has them."""

import uuid
from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.encoders import jsonable_encoder
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload, undefer

from synergy.config import get_settings
from synergy.db import get_db
from synergy.games import pack, unpack
from synergy.models import Group, Membership, Role, Share, now
from synergy.reviews import review_of
from synergy.security import group_member, hash_token, new_token

router = APIRouter(tags=["shares"])
MOST = 50


class NewShare(BaseModel):
    days: Literal[1, 7, 30] = 7
    names: bool = False


class ShareOut(BaseModel):
    id: uuid.UUID
    match_id: str
    names: bool
    author: str | None
    created_at: datetime
    expires_at: datetime
    can_delete: bool
    url: str | None = None  # only in the answer to making it


def show(s: Share, member: Membership) -> ShareOut:
    return ShareOut(
        id=s.id,
        match_id=s.match_id,
        names=s.names,
        author=s.author.name if s.author else None,
        created_at=s.created_at,
        expires_at=s.expires_at,
        can_delete=s.author_id == member.user_id or member.role in (Role.COACH, Role.OWNER),
    )


@router.get("/groups/{group_id}/shares")
def list_shares(
    member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> list[ShareOut]:
    found = db.scalars(
        select(Share)
        .where(Share.group_id == member.group_id, Share.expires_at > now())
        .options(joinedload(Share.author))
        .order_by(Share.created_at.desc())
    )
    return [show(s, member) for s in found]


@router.post("/groups/{group_id}/games/{match_id}/shares", status_code=201)
def share_game(
    match_id: str,
    body: NewShare,
    member: Membership = Depends(group_member(Role.PLAYER)),
    db: Session = Depends(get_db),
) -> ShareOut:
    page = jsonable_encoder(review_of(db, member.group_id, match_id))
    if not page:
        raise HTTPException(404, "There is no review of that game")
    if not body.names:
        for p in page["players"]:
            p["member"] = p["member"] and p["position"].capitalize()
    db.execute(select(Group.id).where(Group.id == member.group_id).with_for_update())
    alive = select(func.count()).where(Share.group_id == member.group_id, Share.expires_at > now())
    if db.scalar(alive) >= MOST:
        raise HTTPException(409, f"A group can have {MOST} links at once. Switch one off first.")
    token = new_token()
    share = Share(
        token_hash=hash_token(token),
        group_id=member.group_id,
        match_id=match_id,
        author_id=member.user_id,
        names=body.names,
        page=pack(page),
        expires_at=now() + timedelta(days=body.days),
    )
    db.add(share)
    db.commit()
    made = show(share, member)
    made.url = f"{get_settings().base_url}/share/{token}"
    return made


@router.delete("/groups/{group_id}/shares/{share_id}", status_code=204)
def stop_sharing(
    share_id: uuid.UUID,
    member: Membership = Depends(group_member(Role.PLAYER)),
    db: Session = Depends(get_db),
) -> None:
    share = db.get(Share, share_id)
    if not share or share.group_id != member.group_id:
        raise HTTPException(404, "Not found")
    if not show(share, member).can_delete:
        raise HTTPException(403, "Only whoever made the link or a coach can switch it off")
    db.delete(share)
    db.commit()


@router.get("/shared/{token}")
def open_share(token: str, db: Session = Depends(get_db)) -> dict:
    """For anybody. Reads one saved copy, so opening it often costs little."""
    share = db.scalar(
        select(Share)
        .where(Share.token_hash == hash_token(token), Share.expires_at > now())
        .options(undefer(Share.page))
    )
    if not share:
        raise HTTPException(404, "This link has expired or was switched off")
    return unpack(share.page)
