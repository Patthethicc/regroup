"""Tests run against a real PostgreSQL. Start dev-db first, or set TEST_DATABASE_URL."""

import os
from datetime import timedelta
from urllib.parse import unquote

os.environ.update(
    ENVIRONMENT="development",
    BASE_URL="http://localhost:5173",
    DATABASE_URL=os.environ.get(
        "TEST_DATABASE_URL",
        "postgresql+psycopg://synergy:synergy@127.0.0.1:5433/synergy_test",
    ),
    SECRET_KEY="only-for-tests-only-for-tests-only-for-tests",
    DISCORD_CLIENT_ID="test-client",
    DISCORD_CLIENT_SECRET="test-secret",
    ADMIN_DISCORD_IDS="1000",
    RIOT_API_KEY="",  # tests must never use the real one
    ASSISTANT_MODEL="",
    STARTING_GROUP="",
    STARTING_RIOT_IDS="",
)

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import make_url, text
from sqlalchemy.orm import Session

from synergy import china, facts, limits, migrate, mobalytics, pros, recaps, reddit
from synergy import riot as riot_client
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.main import create_app
from synergy.models import Base

ORIGIN = {"origin": "http://localhost:5173"}


@pytest.fixture(scope="session", autouse=True)
def database():
    # These tests empty every table, so refuse to touch anything but a test database.
    assert make_url(os.environ["DATABASE_URL"]).database.endswith("_test")
    with get_engine().begin() as db:
        db.execute(text("DROP SCHEMA public CASCADE"))
        db.execute(text("CREATE SCHEMA public"))
    migrate.main()


@pytest.fixture(autouse=True)
def empty_tables(database):
    names = ", ".join(t.name for t in Base.metadata.sorted_tables)
    with get_engine().begin() as db:
        db.execute(text(f"TRUNCATE {names}"))


@pytest.fixture(autouse=True)
def fresh_limits():
    limits.seen.clear()


@pytest.fixture(autouse=True)
def no_outside_world(monkeypatch):
    """Tests put pretend sites in place of these. Nothing real is ever called."""
    closed = httpx.MockTransport(lambda request: httpx.Response(500))
    for module in (china, facts, mobalytics, pros, recaps, reddit, riot_client):
        monkeypatch.setattr(module, "transport", closed)
    monkeypatch.setattr(reddit, "memory", reddit.Memory())
    monkeypatch.setattr(mobalytics, "memory", mobalytics.Memory())
    monkeypatch.setattr(get_settings(), "mobalytics_key", SecretStr(""))
    for name in ("reddit_client_id", "reddit_user"):  # whatever the owner's .env says
        monkeypatch.setattr(get_settings(), name, "")


@pytest.fixture
def db():
    with Session(get_engine()) as session:
        yield session


@pytest.fixture
def settings(monkeypatch):
    """Change one setting for one test."""
    return lambda name, value: monkeypatch.setattr(get_settings(), name, value)


@pytest.fixture
def browser():
    """A new browser with its own cookies."""
    app = create_app()

    def make(name: str | None = None) -> TestClient:
        client = TestClient(
            app, base_url="http://localhost:5173", headers=ORIGIN, follow_redirects=False
        )
        if name:
            assert client.post("/api/auth/development", json={"name": name}).status_code == 200
        return client

    return make


@pytest.fixture
def riot(monkeypatch, settings):
    """A pretend Riot that knows everybody and writes their name in capitals."""
    state = {"status": 200, "asked": []}

    def answer(request):
        path = request.url.raw_path.decode()
        state["asked"].append(path)
        name, tag = (unquote(x).upper() for x in path.split("/")[-2:])
        found = {"puuid": f"puuid-{name}", "gameName": name, "tagLine": tag}
        return httpx.Response(state["status"], json=found)

    settings("riot_api_key", SecretStr("test-key"))
    monkeypatch.setattr(riot_client, "transport", httpx.MockTransport(answer))
    monkeypatch.setattr(riot_client, "PACE", timedelta(0))
    return state
