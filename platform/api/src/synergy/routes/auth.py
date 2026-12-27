"""Sign-in with Discord."""

import base64
import hashlib
import logging
import secrets
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from itsdangerous import BadSignature, URLSafeTimedSerializer
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from synergy.config import get_settings
from synergy.db import get_db
from synergy.models import User, UserSession
from synergy.routes.invites import find_invite
from synergy.security import (
    SESSION_COOKIE,
    hash_token,
    start_session,
)

router = APIRouter(tags=["sign-in"])
log = logging.getLogger(__name__)

DISCORD = "https://discord.com"
SIGN_IN_COOKIE = "sign_in"
SIGN_IN_PATH = "/api/auth/discord"
SIGN_IN_SECONDS = 600


class SignedIn(BaseModel):
    name: str


class Options(BaseModel):
    discord: bool
    development: bool


class DevelopmentLogin(BaseModel):
    name: str = Field(min_length=1, max_length=30, pattern=r"^[\w -]+$")


def signer() -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(get_settings().secret_key.get_secret_value(), salt="sign-in")


def fetch_discord_user(code: str, verifier: str) -> dict:
    """Swaps Discord's one-time code for the person's ID and name. No Discord token is kept."""
    settings = get_settings()
    with httpx.Client(base_url=DISCORD, timeout=10) as client:
        token = client.post(
            "/api/oauth2/token",
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": settings.discord_redirect_url,
                "code_verifier": verifier,
            },
            auth=(settings.discord_client_id, settings.discord_client_secret.get_secret_value()),
        )
        token.raise_for_status()
        user = client.get(
            "/api/users/@me",
            headers={"Authorization": f"Bearer {token.json()['access_token']}"},
        )
        user.raise_for_status()
        return user.json()


def back(problem: str | None = None, invite: str | None = None) -> RedirectResponse:
    path = f"/invite/{invite}" if invite else "/"
    query = f"?problem={problem}" if problem else ""
    answer = RedirectResponse(f"{get_settings().base_url}{path}{query}", status_code=303)
    answer.delete_cookie(SIGN_IN_COOKIE, path=SIGN_IN_PATH)
    return answer


@router.get("/auth/options")
def options() -> Options:
    settings = get_settings()
    return Options(discord=bool(settings.discord_client_id), development=not settings.is_production)


@router.get("/auth/discord/login")
def discord_login(invite: str | None = None) -> RedirectResponse:
    settings = get_settings()
    if not settings.discord_client_id:
        raise HTTPException(503, "Discord sign-in isn't set up")
    state, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode()).digest()
    query = urlencode(
        {
            "client_id": settings.discord_client_id,
            "redirect_uri": settings.discord_redirect_url,
            "response_type": "code",
            "scope": "identify",
            "state": state,
            "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode(),
            "code_challenge_method": "S256",
        }
    )
    answer = RedirectResponse(f"{DISCORD}/oauth2/authorize?{query}", status_code=303)
    answer.set_cookie(
        SIGN_IN_COOKIE,
        signer().dumps({"state": state, "verifier": verifier, "invite": invite}),
        max_age=SIGN_IN_SECONDS,
        httponly=True,
        secure=settings.is_production,
        samesite="lax",
        path=SIGN_IN_PATH,
    )
    return answer


@router.get("/auth/discord/callback")
def discord_callback(
    request: Request, code: str = "", state: str = "", db: Session = Depends(get_db)
) -> RedirectResponse:
    try:
        started = signer().loads(request.cookies.get(SIGN_IN_COOKIE, ""), max_age=SIGN_IN_SECONDS)
    except BadSignature:
        return back("expired")
    invite = started["invite"]
    if not secrets.compare_digest(started["state"].encode(), state.encode()):
        return back("expired", invite)
    if not code:
        return back("cancelled", invite)
    try:
        person = fetch_discord_user(code, started["verifier"])
        discord_id = str(person["id"])
        name = str(person.get("global_name") or person["username"])[:100]
    except (httpx.HTTPError, KeyError, ValueError) as error:
        log.warning("Discord sign-in failed: %s", type(error).__name__)
        return back("discord", invite)

    user = db.scalar(select(User).where(User.discord_id == discord_id))
    if not user:
        invited = invite and find_invite(db, invite)
        if not invited and discord_id not in get_settings().admins:
            return back("not-invited")
        user = User(discord_id=discord_id, name=name)
        db.add(user)
    user.name = name
    db.flush()
    answer = back(invite=invite)
    start_session(db, answer, user)
    db.commit()
    return answer


@router.post("/auth/development")
def development_login(
    body: DevelopmentLogin, response: Response, db: Session = Depends(get_db)
) -> SignedIn:
    """Signs in as a made-up person. Never available in production."""
    if get_settings().is_production:
        raise HTTPException(404)
    discord_id = "dev:" + hashlib.sha256(body.name.encode()).hexdigest()[:24]
    user = db.scalar(select(User).where(User.discord_id == discord_id))
    if not user:
        user = User(discord_id=discord_id, name=body.name)
        db.add(user)
        db.flush()
    start_session(db, response, user)
    db.commit()
    return SignedIn(name=user.name)


@router.post("/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> None:
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        db.execute(delete(UserSession).where(UserSession.token_hash == hash_token(token)))
        db.commit()
    response.delete_cookie(SESSION_COOKIE)
