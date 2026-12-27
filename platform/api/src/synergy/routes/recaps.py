"""Switching a group's Discord recaps on and off."""

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, SecretStr
from sqlalchemy import delete
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import recaps
from synergy.db import get_db
from synergy.models import Membership, Recap, Role, now
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/recaps", tags=["recaps"])
owner = group_member(Role.OWNER)


class Webhook(BaseModel):
    url: SecretStr


class RecapsOut(BaseModel):
    on: bool
    channel: str | None = None
    problem: str | None = None


@router.get("")
def show_recaps(member: Membership = Depends(owner), db: Session = Depends(get_db)) -> RecapsOut:
    found = db.get(Recap, member.group_id)
    if not found:
        return RecapsOut(on=False)
    return RecapsOut(on=True, channel=found.channel, problem=found.problem)


@router.put("")
def switch_on(
    body: Webhook, member: Membership = Depends(owner), db: Session = Depends(get_db)
) -> RecapsOut:
    url = recaps.tidy(body.url.get_secret_value())
    if not url:
        raise HTTPException(422, "That isn't a Discord webhook address. Copy it from Discord.")
    try:
        name = recaps.channel(url)
    except recaps.Refused as error:
        raise HTTPException(422, "Discord doesn't know that webhook. Copy it again.") from error
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(503, "Discord isn't answering. Try again in a while.") from error
    # Only sessions from now on, not the ones already played.
    newest = recaps.newest_end(db, member.group_id)
    values = {"url": url, "channel": name, "problem": None}
    db.execute(
        insert(Recap)
        .values(group_id=member.group_id, done_until=newest[0] if newest else now(), **values)
        .on_conflict_do_update(index_elements=[Recap.group_id], set_=values)
    )
    db.commit()
    return RecapsOut(on=True, channel=name)


@router.delete("", status_code=204)
def switch_off(member: Membership = Depends(owner), db: Session = Depends(get_db)) -> None:
    db.execute(delete(Recap).where(Recap.group_id == member.group_id))
    db.commit()
