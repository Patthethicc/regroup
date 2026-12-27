"""Are ranked games being read right now? If not, why?"""

from datetime import date, datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from synergy import china, collect
from synergy.config import get_settings
from synergy.db import get_db
from synergy.models import DraftGame, RiotPace, now
from synergy.routes.health import worker_alive
from synergy.security import current_user

router = APIRouter(tags=["collecting"], dependencies=[Depends(current_user)])
RECENT = timedelta(minutes=10)

# off: switched off in .env. stopped: no background worker. no_key, refused, down: Riot.
# waiting: nothing came in for ten minutes, but nothing is known to be wrong.
State = Literal["reading", "waiting", "full", "off", "stopped", "no_key", "refused", "down"]


class Region(BaseModel):
    region: str
    games: int
    wanted: int
    last_hour: int
    last_read: datetime | None


class Collecting(BaseModel):
    state: State
    games: int
    wanted: int
    last_hour: int
    last_read: datetime | None
    regions: list[Region]
    china: date | None  # the day the super server's numbers are from


@router.get("/collecting")
def collecting(db: Session = Depends(get_db)) -> Collecting:
    settings, clock = get_settings(), now()
    usable, prefix = DraftGame.picks.is_not(None), func.split_part(DraftGame.id, "_", 1)
    lately = DraftGame.read_at > clock - timedelta(hours=1)
    # Games that couldn't be used count for "last read": the reader was busy with them too.
    found = {
        name: (games, hour, last)
        for name, games, hour, last in db.execute(
            select(
                prefix,
                func.count(case((usable, 1))),
                func.count(case((usable & lately, 1))),
                func.max(DraftGame.read_at),
            ).group_by(prefix)
        )
    }
    want = settings.draft_games
    regions = []
    for name, share in collect.shares(want).items():
        games, hour, last = found.get(name, (0, 0, None))
        regions.append(
            Region(region=name, games=games, wanted=share, last_hour=hour, last_read=last)
        )
    last = max((r.last_read for r in regions if r.last_read), default=None)
    servers = {s for r in regions for s in (r.region.lower(), collect.REGIONS[r.region])}
    problems = set(db.scalars(select(RiotPace.problem).where(RiotPace.server.in_(servers))))
    state: State = "waiting"
    if not want:
        state = "off"
    elif not worker_alive(db):
        state = "stopped"
    elif not settings.riot_api_key.get_secret_value().strip():
        state = "no_key"
    elif "refused" in problems:
        state = "refused"
    elif last and last > clock - RECENT:
        state = "reading"
    elif "down" in problems:
        state = "down"
    elif all(r.games >= r.wanted for r in regions):
        state = "full"
    seen = china.current(db)
    return Collecting(
        state=state,
        games=sum(r.games for r in regions),
        wanted=want,
        last_hour=sum(r.last_hour for r in regions),
        last_read=last,
        regions=regions,
        china=seen.day if seen else None,
    )
