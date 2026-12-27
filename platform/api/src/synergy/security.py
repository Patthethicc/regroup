"""Who is asking, and what they may do."""

import hashlib
import secrets
import uuid
from datetime import timedelta

from fastapi import Depends, HTTPException, Request, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy.config import get_settings
from synergy.db import get_db
from synergy.models import Membership, Role, User, UserSession, now

SESSION_COOKIE = "session"
SESSION_LENGTH = timedelta(days=30)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Tokens are long and random, so a plain fast hash is enough."""
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, response: Response, user: User) -> None:
    token = new_token()
    db.add(
        UserSession(
            token_hash=hash_token(token), user_id=user.id, expires_at=now() + SESSION_LENGTH
        )
    )
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(SESSION_LENGTH.total_seconds()),
        httponly=True,
        secure=get_settings().is_production,
        samesite="lax",
    )


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = request.cookies.get(SESSION_COOKIE)
    found = db.get(UserSession, hash_token(token)) if token else None
    if not found or found.expires_at <= now():
        raise HTTPException(401, "Sign in first")
    return found.user


def group_member(minimum: Role = Role.VIEWER):
    """Every route under /groups/{group_id} must use this. It is what keeps groups apart."""

    def check(
        group_id: uuid.UUID, user: User = Depends(current_user), db: Session = Depends(get_db)
    ) -> Membership:
        member = db.scalar(
            select(Membership).where(Membership.group_id == group_id, Membership.user_id == user.id)
        )
        if not member:
            # The same answer as for a group that doesn't exist, so IDs can't be probed.
            raise HTTPException(404, "Group not found")
        if Role(member.role).rank < minimum.rank:
            raise HTTPException(403, f"Only a {minimum} can do this")
        return member

    return check
