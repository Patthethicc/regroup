"""Reads what one person has been playing lately, for Solo Queue baselines and scouting."""

import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import riot
from synergy.db import get_engine
from synergy.games import LANES, WORKER, usable
from synergy.models import Membership, SoloGame, User, now

log = logging.getLogger(__name__)
SOLO = 420
NEWEST, DAYS = 30, 90  # games for each person, and how far back


def ids(puuid: str, count: int, **which) -> list[str]:
    since = int((now() - timedelta(days=DAYS)).timestamp())
    path = f"/lol/match/v5/matches/by-puuid/{puuid}/ids"
    return riot.get(riot.MATCHES, path, start=0, count=count, startTime=since, **which, **WORKER)


def details(match_id: str) -> dict | None:
    return riot.get(riot.MATCHES, f"/lol/match/v5/matches/{match_id}", **WORKER)


def line(found: dict | None, puuid: str) -> dict:
    """What we keep of one player's game. Without a seat it can't be used."""
    info = found["info"] if found else {"gameCreation": now().timestamp() * 1000, "gameDuration": 0}
    out = {
        "played_at": datetime.fromtimestamp(info["gameCreation"] / 1000, UTC),
        "seconds": info["gameDuration"],
    }
    me = next((p for p in (usable(found) or {}).values() if p["puuid"] == puuid), None)
    if me:
        side = [p for p in info["participants"] if p["teamId"] == me["teamId"]]
        out |= {
            "seat": LANES.index(me["teamPosition"]),
            "champion": me["championName"],
            "won": me["win"],
            "kills": me["kills"],
            "deaths": me["deaths"],
            "assists": me["assists"],
            "cs": me["totalMinionsKilled"] + me["neutralMinionsKilled"],
            "gold": me["goldEarned"],
            "team_kills": sum(p["kills"] for p in side),
        }
    return out


def collect() -> None:
    """The newest Solo Queue games of everybody in a group. Only new ones are fetched."""
    with Session(get_engine()) as db:
        db.execute(delete(SoloGame).where(SoloGame.played_at < now() - timedelta(days=DAYS)))
        # A changed Riot ID means another account, so the old one's games no longer fit.
        db.execute(
            delete(SoloGame).where(
                SoloGame.user_id == User.id, SoloGame.puuid.is_distinct_from(User.riot_puuid)
            )
        )
        db.commit()
        people = db.execute(
            select(User.id, User.riot_puuid)
            .where(User.riot_puuid.is_not(None), User.id.in_(select(Membership.user_id)))
            .order_by(User.id)
        ).all()
        db.commit()
        for user_id, puuid in people:
            try:
                found = ids(puuid, NEWEST, queue=SOLO) or []
                known = set(
                    db.scalars(select(SoloGame.match_id).where(SoloGame.user_id == user_id))
                )
                db.commit()
                for match_id in [i for i in found if i not in known]:
                    row = {"user_id": user_id, "match_id": match_id, "puuid": puuid}
                    row |= line(details(match_id), puuid)
                    # They may have left or changed their Riot ID in the meantime.
                    if db.scalar(
                        select(User.id)
                        .where(User.id == user_id, User.riot_puuid == puuid)
                        .with_for_update()
                    ):
                        db.execute(insert(SoloGame).values(row).on_conflict_do_nothing())
                    db.commit()
            except riot.Misunderstood:  # from another key. check_group asks for the right one
                continue
            except riot.Unanswered as error:
                log.warning("Solo Queue games paused: %s", error)
                return
