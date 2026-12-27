from datetime import timedelta
from urllib.parse import parse_qs, urlparse

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy import select, update

from synergy.config import Settings
from synergy.models import User, UserSession, now
from synergy.routes import auth


@pytest.fixture
def discord(monkeypatch):
    """Discord answers with this person, without using the network."""
    person = {"id": "1000", "username": "ana", "global_name": "Ana"}
    monkeypatch.setattr(auth, "fetch_discord_user", lambda code, verifier: person)
    return person


def sign_in(client, invite=None, **change):
    start = client.get("/api/auth/discord/login", params={"invite": invite} if invite else {})
    state = parse_qs(urlparse(start.headers["location"]).query)["state"][0]
    return client.get("/api/auth/discord/callback", params={"code": "abc", "state": state} | change)


def test_needs_sign_in(browser):
    client = browser()
    for path in ("/api/me", "/api/groups"):
        assert client.get(path).status_code == 401


def test_discord_sends_the_right_request(browser):
    location = browser().get("/api/auth/discord/login").headers["location"]
    query = parse_qs(urlparse(location).query)
    assert location.startswith("https://discord.com/oauth2/authorize?")
    assert query["scope"] == ["identify"]
    assert query["code_challenge_method"] == ["S256"]
    assert query["redirect_uri"] == ["http://localhost:5173/api/auth/discord/callback"]


def test_admin_signs_in(browser, discord):
    client = browser()
    assert sign_in(client).headers["location"] == "http://localhost:5173/"
    assert client.get("/api/me").json()["name"] == "Ana"


def test_stranger_needs_an_invite(browser, discord, db):
    discord["id"] = "2000"
    client = browser()
    assert "problem=not-invited" in sign_in(client).headers["location"]
    assert "problem=not-invited" in sign_in(client, invite="made-up").headers["location"]
    assert client.get("/api/me").status_code == 401
    assert db.scalar(select(User)) is None


def test_invite_lets_a_stranger_in(browser, discord):
    owner = browser("Owner")
    group = owner.post("/api/groups", json={"name": "Five"}).json()["id"]
    url = owner.post(f"/api/groups/{group}/invites", json={}).json()["url"]
    token = url.rsplit("/", 1)[1]
    discord["id"] = "2000"
    client = browser()
    assert sign_in(client, invite=token).headers["location"] == url
    assert client.post(f"/api/invites/{token}/accept").json()["name"] == "Five"


def test_wrong_state_is_refused(browser, discord):
    client = browser()
    assert "problem=expired" in sign_in(client, state="other").headers["location"]
    assert client.get("/api/me").status_code == 401


def test_callback_without_a_start_is_refused(browser, discord):
    answer = browser().get("/api/auth/discord/callback", params={"code": "a", "state": "b"})
    assert "problem=expired" in answer.headers["location"]


def test_cancelled_at_discord(browser, discord):
    assert "problem=cancelled" in sign_in(browser(), code="").headers["location"]


def test_discord_failure_is_shown(browser, monkeypatch):
    def fail(code, verifier):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(auth, "fetch_discord_user", fail)
    assert "problem=discord" in sign_in(browser()).headers["location"]


def test_logout_ends_the_session(browser):
    client = browser("Ana")
    token = client.cookies["session"]
    assert client.post("/api/auth/logout").status_code == 204
    again = browser()
    again.cookies.set("session", token)
    assert again.get("/api/me").status_code == 401


def test_old_session_is_refused(browser, db):
    client = browser("Ana")
    db.execute(update(UserSession).values(expires_at=now() - timedelta(seconds=1)))
    db.commit()
    assert client.get("/api/me").status_code == 401


def test_only_a_hash_of_the_session_is_stored(browser, db):
    client = browser("Ana")
    assert db.scalar(select(UserSession.token_hash)) != client.cookies["session"]


@pytest.mark.parametrize("origin", ["https://evil.example", None])
def test_other_sites_cannot_change_anything(browser, origin):
    client = browser("Ana")
    del client.headers["origin"]
    headers = {"origin": origin} if origin else {}
    answer = client.post("/api/groups", json={"name": "X"}, headers=headers)
    assert answer.status_code == 403


def test_development_login_is_off_in_production(browser, settings):
    client = browser()
    settings("environment", "production")
    assert client.post("/api/auth/development", json={"name": "Ana"}).status_code == 404
    assert client.get("/api/auth/options").json()["development"] is False


@pytest.mark.parametrize(
    "bad",
    [{"base_url": "http://a.example"}, {"secret_key": "short"}, {"discord_client_id": ""}],
)
def test_production_refuses_unsafe_settings(bad):
    good = {
        "environment": "production",
        "base_url": "https://a.example",
        "database_url": "postgresql+psycopg://x",
        "secret_key": "s" * 40,
        "discord_client_id": "id",
        "discord_client_secret": "secret",
    }
    Settings(_env_file=None, **good)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, **good | bad)
