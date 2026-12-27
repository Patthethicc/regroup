"""The signed-in person: their Discord name, their Riot IDs and their data."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from synergy import accounts, people, riot
from synergy.db import get_db
from synergy.models import RiotAccount, User
from synergy.security import SESSION_COOKIE, current_user

router = APIRouter(prefix="/me", tags=["me"])
MOST = 5
TAKEN = "Somebody else here already uses that Riot ID."


class OtherAccount(BaseModel):
    id: uuid.UUID
    riot_id: str
    checked: bool


class Me(BaseModel):
    name: str
    riot_id: str | None
    riot_checked: bool
    accounts: list[OtherAccount]


class RiotId(BaseModel):
    riot_id: str = Field(max_length=60)


def show(user: User) -> Me:
    return Me(
        name=user.name,
        riot_id=user.riot_id,
        riot_checked=user.riot_puuid is not None,
        accounts=[
            OtherAccount(id=a.id, riot_id=f"{a.name}#{a.tag}", checked=a.puuid is not None)
            for a in user.accounts
        ],
    )


def split(riot_id: str) -> tuple[str, str]:
    try:
        return riot.split(riot_id)
    except ValueError as error:
        raise HTTPException(422, str(error)) from None


@router.get("")
def me(user: User = Depends(current_user)) -> Me:
    return show(user)


@router.put("/riot-id")
def set_riot_id(
    body: RiotId, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> Me:
    name, tag = split(body.riot_id)
    try:
        account = riot.find_account(name, tag)
    except riot.Unanswered:
        same = f"{name}#{tag}".lower() == (user.riot_id or "").lower()
        account = riot.Account(user.riot_puuid if same else None, name, tag)
    if not account:
        raise HTTPException(422, "Riot doesn't know that Riot ID. Check the name and the tag.")
    if people.used_by_others(db, user, account):
        raise HTTPException(409, TAKEN)
    # It may have been one of their other accounts until now.
    db.execute(
        delete(RiotAccount).where(RiotAccount.user_id == user.id, people.same_other(account))
    )
    user.riot_name, user.riot_tag, user.riot_puuid = account.name, account.tag, account.puuid
    try:
        db.flush()
        people.claim(db, user)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, TAKEN) from None
    return show(user)


@router.post("/accounts", status_code=201)
def add_account(
    body: RiotId, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> Me:
    """Another Riot account of the same person. Its games count as theirs."""
    name, tag = split(body.riot_id)
    if not user.riot_name:
        raise HTTPException(409, "Add your main Riot ID first.")
    if accounts.held_count(db, user.id) >= MOST:
        raise HTTPException(409, f"You can add {MOST} more accounts. Remove one first.")
    try:
        account = riot.find_account(name, tag)
    except riot.Unanswered:
        account = riot.Account(None, name, tag)
    if not account:
        raise HTTPException(422, "Riot doesn't know that Riot ID. Check the name and the tag.")
    if account.puuid == user.riot_puuid and account.puuid:
        raise HTTPException(409, "That is already your main account.")
    if f"{account.name}#{account.tag}".lower() == user.riot_id.lower():
        raise HTTPException(409, "That is already your main account.")
    if people.used_by_others(db, user, account):
        raise HTTPException(409, TAKEN)
    db.add(RiotAccount(user_id=user.id, name=account.name, tag=account.tag, puuid=account.puuid))
    try:
        db.flush()
        db.expire(user)
        people.claim(db, user)
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "You already added that account.") from None
    return show(user)


@router.delete("/accounts/{account_id}", status_code=204)
def remove_account(
    account_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> None:
    gone = db.scalar(
        delete(RiotAccount)
        .where(RiotAccount.id == account_id, RiotAccount.user_id == user.id)
        .returning(RiotAccount.id)
    )
    if not gone:
        raise HTTPException(404, "Not found")
    db.commit()


@router.get("/export")
def export(
    response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> dict:
    response.headers["Content-Disposition"] = 'attachment; filename="regroup.json"'
    return accounts.export(db, user)


@router.delete("", status_code=204)
def delete_me(
    response: Response, user: User = Depends(current_user), db: Session = Depends(get_db)
) -> None:
    accounts.forget(db, user)
    response.delete_cookie(SESSION_COOKIE)
