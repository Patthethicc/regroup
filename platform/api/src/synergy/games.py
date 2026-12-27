"""Finds the Ranked Flex games a group played together and stores them.

Only the worker calls this. Finding and fetching are separate steps, so an import that stops
halfway carries on where it was. The rules for usable games come from flex-review (MIT).
"""

import gzip
import json
import logging
import uuid
from collections import Counter
from datetime import UTC, datetime

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import riot
from synergy.analysis import review
from synergy.db import get_engine
from synergy.models import (
    Group,
    GroupMatch,
    Match,
    MatchPlayer,
    Membership,
    RiotAccount,
    User,
    now,
)

log = logging.getLogger(__name__)

FLEX = 440
TOGETHER = 4  # parties are 1, 2, 3 or 5, so four of us means one friend hasn't joined the group
SHORTEST = 600  # seconds. Anything shorter is a remake.
PAGES, NEWEST = 3, 100  # hundreds of games to look through for each person, and games to keep
LANES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")
WORKER = {"patience": 180, "tries": 3}


def confirmed(db: Session, group_id: uuid.UUID) -> dict[str, User]:
    """Everybody in the group by Riot account. Somebody with two accounts is in it twice."""
    here = select(Membership.user_id).where(Membership.group_id == group_id)
    more = db.execute(
        select(RiotAccount.puuid, User)
        .join(User, User.id == RiotAccount.user_id)
        .where(User.id.in_(here), RiotAccount.puuid.is_not(None))
    )
    people = db.scalars(select(User).where(User.id.in_(here), User.riot_puuid.is_not(None)))
    return {**{puuid: u for puuid, u in more}, **{u.riot_puuid: u for u in people}}


def history(puuid: str) -> list[str]:
    path, ids = f"/lol/match/v5/matches/by-puuid/{puuid}/ids", []
    for start in range(0, PAGES * 100, 100):
        page = riot.get(riot.MATCHES, path, queue=FLEX, start=start, count=100, **WORKER) or []
        ids += page
        if len(page) < 100:
            break
    return ids


def check_group(group_id: uuid.UUID) -> None:
    """Lists the games this group played together. import_waiting fetches them."""
    with Session(get_engine()) as db:
        puuids = list(confirmed(db, group_id))
        db.commit()  # don't hold a transaction open while waiting for Riot
        seen: Counter[str] = Counter()
        if len(puuids) >= TOGETHER:
            for puuid in puuids:
                try:
                    seen.update(history(puuid))
                except riot.Misunderstood:
                    # From another key. check_riot_ids will ask for the right one.
                    db.execute(update(User).where(User.riot_puuid == puuid).values(riot_puuid=None))
                    db.execute(
                        update(RiotAccount).where(RiotAccount.puuid == puuid).values(puuid=None)
                    )
                    db.commit()
                except riot.Unanswered as error:
                    log.warning("Couldn't look for games: %s", error)
                    # Stop the "checking" sign. The half-hourly check tries again.
                    db.execute(
                        update(Group).where(Group.id == group_id).values(check_asked_at=None)
                    )
                    db.commit()
                    return
        found = [m for m, count in seen.items() if count >= TOGETHER]
        found = sorted(found, key=lambda m: int(m.split("_")[1]), reverse=True)[:NEWEST]
        # The group may have been removed in the meantime.
        if db.scalar(select(Group.id).where(Group.id == group_id).with_for_update()):
            if found:
                db.execute(
                    insert(Match)
                    .values([{"id": m, "state": "waiting"} for m in sorted(found)])
                    .on_conflict_do_nothing()
                )
                db.execute(
                    insert(GroupMatch)
                    .values([{"group_id": group_id, "match_id": m} for m in found])
                    .on_conflict_do_nothing()
                )
                for match in db.scalars(
                    select(Match).where(Match.id.in_(found), Match.state == "ready")
                ).all():
                    link(db, match)
            db.execute(update(Group).where(Group.id == group_id).values(checked_at=now()))
        db.commit()


def import_waiting() -> None:
    """Fetches games one by one, newest first, until none are left or Riot stops answering."""
    while True:
        with Session(get_engine()) as db:
            match_id = db.scalar(
                select(Match.id)
                .where(Match.state == "waiting")
                # IDs look like SG2_123. Longer numbers are newer.
                .order_by(func.length(Match.id).desc(), Match.id.desc())
                .limit(1)
            )
        if not match_id:
            return
        path = f"/lol/match/v5/matches/{match_id}"
        try:
            details = riot.get(riot.MATCHES, path, **WORKER)
            slots = usable(details)
            timeline = riot.get(riot.MATCHES, f"{path}/timeline", **WORKER) if slots else None
        except riot.Unanswered as error:
            log.warning("Import paused: %s", error)
            return
        except riot.Misunderstood:
            slots = timeline = None
        store(match_id, details if timeline else None, slots, timeline)


def usable(details: dict | None) -> dict[int, dict] | None:
    """The ten players by slot, or None for a remake or when a position is unclear."""
    if not details or details["info"]["gameDuration"] < SHORTEST:
        return None
    slots = {
        LANES.index(p["teamPosition"]) + (1 if p["teamId"] == 100 else 6): p
        for p in details["info"]["participants"]
        if p.get("teamPosition") in LANES
    }
    return slots if len(slots) == 10 else None


def store(match_id: str, details: dict | None, slots: dict | None, timeline: dict | None) -> None:
    with Session(get_engine()) as db:
        match = db.get(Match, match_id, with_for_update=True)
        if not match or match.state != "waiting":
            return
        if not details:
            match.state = "skipped"
            db.commit()
            return
        info = details["info"]
        match.state = "ready"
        match.played_at = datetime.fromtimestamp(info["gameCreation"] / 1000, UTC)
        match.seconds = info["gameDuration"]
        match.patch = ".".join(info["gameVersion"].split(".")[:2])
        match.blue_won = slots[1]["win"]
        match.details, match.timeline = pack(details), pack(timeline)
        db.add_all(
            MatchPlayer(
                match_id=match_id,
                slot=slot,
                puuid=p["puuid"],
                champion=p["championName"],
                kills=p["kills"],
                deaths=p["deaths"],
                assists=p["assists"],
                cs=p["totalMinionsKilled"] + p["neutralMinionsKilled"],
                gold=p["goldEarned"],
            )
            for slot, p in slots.items()
        )
        work_out(match, details, slots, timeline)
        db.flush()
        link(db, match)
        db.commit()


def work_out(match: Match, details: dict, slots: dict, timeline: dict) -> None:
    try:
        match.facts = pack(review.shrink(slots, details["info"], timeline))
    except (KeyError, IndexError, TypeError, ValueError) as error:
        # The game still counts and is listed. Only its review is missing.
        log.warning("No review for %s: %s", match.id, type(error).__name__)
        match.facts = None
    match.facts_version = review.VERSION


def refresh_facts() -> None:
    """Goes over games saved by an older version. Riot isn't asked again."""
    while True:
        with Session(get_engine()) as db:
            match = db.scalar(
                select(Match)
                .where(Match.state == "ready", Match.facts_version < review.VERSION)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if not match:
                return
            details = unpack(match.details)
            work_out(match, details, usable(details), unpack(match.timeline))
            db.commit()


def unpack(saved: bytes) -> dict:
    return json.loads(gzip.decompress(saved))


def pack(answer: dict) -> bytes:
    return gzip.compress(json.dumps(answer, separators=(",", ":")).encode(), mtime=0)


def link(db: Session, match: Match) -> None:
    """Works out which side each waiting group was on. Not a group's game if they were split."""
    sides = {
        p.puuid: p.slot <= 5
        for p in db.scalars(select(MatchPlayer).where(MatchPlayer.match_id == match.id))
    }
    for found in db.scalars(
        select(GroupMatch).where(GroupMatch.match_id == match.id, GroupMatch.blue.is_(None))
    ).all():
        # By person: somebody's second account in the same game isn't another friend.
        ours = {u.id: sides[p] for p, u in confirmed(db, found.group_id).items() if p in sides}
        count = Counter(ours.values())
        blue, together = count.most_common(1)[0] if count else (True, 0)
        if together >= TOGETHER:
            found.blue = blue
        else:
            db.delete(found)
