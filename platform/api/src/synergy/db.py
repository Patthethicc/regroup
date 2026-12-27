"""The database connection."""

from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

from synergy.config import get_settings


@lru_cache
def get_engine() -> Engine:
    return create_engine(get_settings().database_url.get_secret_value(), pool_pre_ping=True)


def get_db() -> Iterator[Session]:
    """One session per request. Anything not committed is rolled back."""
    with Session(get_engine()) as session:
        yield session
