import subprocess
import sys
from datetime import timedelta

import pytest
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from sqlalchemy import select, text

from synergy import jobs, migrate
from synergy.db import get_engine
from synergy.models import Base, User, UserSession, now


def test_health(browser):
    assert browser().get("/api/health").json() == {"status": "ok", "worker": False}


def test_migrations_match_the_models():
    def ours(name, kind, parents):
        return not (kind == "table" and name.startswith("procrastinate_"))

    with get_engine().connect() as db:
        context = MigrationContext.configure(db, opts={"include_name": ours, "compare_type": True})
        assert compare_metadata(context, Base.metadata) == []


def test_migrating_twice_is_harmless():
    migrate.main()


def test_worker_runs_a_queued_job(db):
    user = User(discord_id="1", name="Ana")
    db.add(user)
    db.flush()
    for token, days in (("old", -1), ("current", 1)):
        db.add(
            UserSession(token_hash=token, user_id=user.id, expires_at=now() + timedelta(days=days))
        )
    db.commit()
    with jobs.queue.open():
        job = jobs.remove_expired.defer(timestamp=0)
    jobs.run(wait=False)
    status = db.scalar(text("SELECT status FROM procrastinate_jobs WHERE id = :id"), {"id": job})
    assert status == "succeeded"
    assert db.scalars(select(UserSession.token_hash)).all() == ["current"]


def test_every_entry_point_starts_on_its_own():
    """Tests load everything together, which can hide two modules that need each other."""
    modules = ("main", "worker", "jobs", "recaps", "backtest")
    started = [subprocess.Popen([sys.executable, "-c", f"import synergy.{m}"]) for m in modules]
    assert [p.wait() for p in started] == [0] * len(modules)


@pytest.mark.parametrize("another_waits", [False, True])
def test_a_job_cut_off_by_a_crash_doesnt_block_the_rest(db, another_waits):
    """A power cut leaves a job marked as running, and its lock keeps every later one waiting."""
    with jobs.queue.open():
        cut_off = jobs.refresh_game_facts.defer(timestamp=1)
        db.execute(
            text("UPDATE procrastinate_jobs SET status = 'doing' WHERE id = :id"), {"id": cut_off}
        )
        db.commit()
        if another_waits:
            jobs.refresh_game_facts.defer(timestamp=2)
        jobs.rescue.defer(timestamp=0)
    left = text(
        "SELECT count(*) FROM procrastinate_jobs "
        "WHERE task_name = 'refresh_game_facts' AND status IN ('todo', 'doing')"
    )
    # The worker's own repeat may queue one more. A blocked one would never go.
    for _ in range(6):
        jobs.run(wait=False)
        db.rollback()
        if not db.scalar(left):
            break
    assert db.scalar(left) == 0
