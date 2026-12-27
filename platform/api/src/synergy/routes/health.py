"""Is the service up? Docker and an uptime monitor can ask this."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from synergy.db import get_db

router = APIRouter(tags=["health"])


class Health(BaseModel):
    status: str
    worker: bool  # whether the background worker gave a sign of life in the last two minutes


def worker_alive(db: Session) -> bool:
    alive = text(
        "SELECT EXISTS (SELECT FROM procrastinate_workers "
        "WHERE last_heartbeat > now() - interval '2 minutes')"
    )
    return db.scalar(alive)


@router.get("/health")
def health(db: Session = Depends(get_db)) -> Health:
    return Health(status="ok", worker=worker_alive(db))
