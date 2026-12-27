"""Alembic's entry point."""

from alembic import context

from synergy.db import get_engine
from synergy.models import Base


def ours(name, kind, parents) -> bool:
    """Leave the job queue's own tables alone."""
    return not (kind == "table" and name.startswith("procrastinate_"))


with get_engine().connect() as connection:
    context.configure(
        connection=connection, target_metadata=Base.metadata, include_name=ours, compare_type=True
    )
    with context.begin_transaction():
        context.run_migrations()
