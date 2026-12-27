"""Brings the database up to date: uv run python -m synergy.migrate"""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import text

from synergy import people
from synergy.db import get_engine

ROOT = Path(__file__).resolve().parents[2]


def main() -> None:
    config = Config(ROOT / "alembic.ini")
    config.set_main_option("script_location", str(ROOT / "migrations").replace("%", "%%"))
    command.upgrade(config, "head")

    # The job queue brings its own tables. Upgrading procrastinate later may need its own
    # migration files too: see its release notes.
    with get_engine().connect() as db:
        exists = db.scalar(text("SELECT to_regclass('procrastinate_jobs')"))
    if not exists:
        from synergy.jobs import queue

        with queue.open():
            queue.schema_manager.apply_schema()
    people.add_starting_group()


if __name__ == "__main__":
    main()
