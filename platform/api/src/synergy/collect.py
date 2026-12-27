"""Reads Ranked Flex games from the ladder, so the draft page knows how champions do.

Slow on purpose: it only takes a turn at Riot when nobody else is waiting for one. Which ranks to
read and the idea come from flex-review (MIT). Who played is never stored with a game.
"""

import logging
import random
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import facts, riot
from synergy.analysis import champions
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.games import FLEX, pack, usable
from synergy.models import DraftGame, DraftTables, LadderPlayer, now

log = logging.getLogger(__name__)

# Where ranked games are read, and Riot's match server for each. Game IDs start with the region.
REGIONS = {"SG2": riot.MATCHES, "KR": "asia", "EUW1": "europe", "NA1": "americas"}
TIERS, DIVISIONS = ("GOLD", "PLATINUM", "EMERALD"), ("I", "II", "III", "IV")
EACH, DEEPEST = 8, 16  # games for each player, ladder pages to choose from
TOPPING_UP = 3  # players read in one go once there are enough games, to keep them fresh
SLICE = 270  # seconds, so the five-minute repeat starts after it ends
ENOUGH = 3000  # games before the page shows numbers
DAMAGE = ("physical", "magic", "true")


class TimeUp(Exception):
    pass


def held(db: Session, region: str = "") -> int:
    ours = DraftGame.id.startswith(f"{region}_", autoescape=True) if region else True
    return db.scalar(select(func.count()).where(DraftGame.picks.is_not(None), ours))


def shares(want: int) -> dict[str, int]:
    """How many games to keep from each region."""
    named = [r.strip().upper() for r in get_settings().draft_regions.split(",")]
    used = [r for r in REGIONS if r in named] or ["SG2"]
    return {r: want // len(used) + (i < want % len(used)) for i, r in enumerate(used)}


def season(db: Session) -> tuple[str, datetime]:
    """What this season's patches start with, and when to look from. Patch 16.x is 2026."""
    major = facts.patch(db).split(".")[0]
    return f"{major}.", datetime(2010 + int(major), 1, 1, tzinfo=UTC)


def trim(db: Session, want: int) -> None:
    """Keeps each region's newest games. Last season's go once this one has enough by itself."""
    ours = season(db)[0]
    this = select(func.count()).where(
        DraftGame.picks.is_not(None), DraftGame.patch.startswith(ours)
    )
    if db.scalar(this) >= min(ENOUGH, want):
        db.execute(delete(DraftGame).where(~DraftGame.patch.startswith(ours)))
    for region, most in shares(want).items():
        theirs = DraftGame.id.startswith(f"{region}_", autoescape=True)
        usable_ones = select(DraftGame.played_at).where(DraftGame.picks.is_not(None), theirs)
        order = usable_ones.order_by(DraftGame.played_at.desc())
        last = db.scalar(order.offset(most - 1).limit(1)) if most else None
        if last:
            db.execute(delete(DraftGame).where(theirs, DraftGame.played_at < last))
    db.commit()


def collect(seconds: float = SLICE) -> None:
    want, until = get_settings().draft_games, time.monotonic() + seconds
    if not want:
        return
    with Session(get_engine()) as db:
        trim(db, want)
    # Riot counts requests for each region by itself, so they can all be read at once.
    regions = shares(want)
    with ThreadPoolExecutor(len(regions)) as pool:
        new = sum(pool.map(lambda r: collect_region(r, regions[r], until), regions))
    if new:
        with Session(get_engine()) as db:
            trim(db, want)
            build(db)
        log.info("Read %s ranked games", new)


def collect_region(region: str, want: int, until: float) -> int:
    new = 0

    def ask(server: str, path: str, **query):
        while time.monotonic() < until:
            try:
                return riot.get(server, path, patience=1.3, tries=2, **query)
            except riot.Unanswered as error:
                if str(error) != "busy":
                    raise
                time.sleep(1)  # an import or a person is using the turns
        raise TimeUp

    with Session(get_engine()) as db:
        left, since, people = want - held(db, region), season(db)[1], 0
        if left <= 0:  # full: only games newer than the oldest one are of use
            oldest = select(func.min(DraftGame.played_at)).where(
                DraftGame.picks.is_not(None),
                DraftGame.id.startswith(f"{region}_", autoescape=True),
            )
            since = max(since, db.scalar(oldest) or since)
        db.commit()
        waiting = select(LadderPlayer).where(LadderPlayer.region == region)
        try:
            while new < left or (left <= 0 and people < TOPPING_UP):
                player = db.scalar(waiting.order_by(func.random()).limit(1))
                db.commit()
                if not player:
                    if not find_players(db, ask, region):
                        break
                    continue
                new, people = new + read(db, ask, region, player.puuid, since), people + 1
                db.delete(player)
                db.commit()
        except TimeUp:
            pass
        except riot.Unanswered as error:
            log.warning("Collecting from %s paused: %s", region, error)
        db.rollback()
    return new


def find_players(db: Session, ask, region: str) -> int:
    """People from a random page of every division, so each rank is read evenly."""
    found = set()
    for tier in TIERS:
        for division in DIVISIONS:
            page, path = random.randint(1, DEEPEST), f"RANKED_FLEX_SR/{tier}/{division}"  # noqa: S311
            while page:
                people = ask(region.lower(), f"/lol/league/v4/entries/{path}", page=page) or []
                found |= {p["puuid"] for p in people if not p.get("inactive")}
                page = 0 if people else page // 2  # past the last page
    if found:
        rows = [{"puuid": p, "region": region} for p in found]
        db.execute(insert(LadderPlayer).values(rows).on_conflict_do_nothing())
        db.commit()
    return len(found)


def read(db: Session, ask, region: str, puuid: str, since: datetime) -> int:
    path, ours = f"/lol/match/v5/matches/by-puuid/{puuid}/ids", season(db)[0]
    start, server = int(since.timestamp()), REGIONS[region]
    try:
        ids = ask(server, path, queue=FLEX, count=EACH, startTime=start) or []
    except riot.Misunderstood:  # an ID from an older Riot key
        return 0
    ids = [i for i in ids if i.startswith(f"{region}_")]  # someone who moved
    known = set(db.scalars(select(DraftGame.id).where(DraftGame.id.in_(ids))))
    db.commit()
    new = 0
    for match_id in [i for i in ids if i not in known]:
        game = shrink(ask(server, f"/lol/match/v5/matches/{match_id}"))
        if game["picks"] and not game["patch"].startswith(ours):
            game = {"played_at": game["played_at"], "picks": None}
        db.execute(insert(DraftGame).values(id=match_id, **game).on_conflict_do_nothing())
        db.commit()
        new += game["picks"] is not None
    return new


def shrink(details: dict | None) -> dict:
    slots = usable(details)
    if not slots:
        return {"played_at": now(), "picks": None}  # kept so it isn't fetched again
    info = details["info"]
    return {
        "patch": ".".join(info["gameVersion"].split(".")[:2]),
        "played_at": datetime.fromtimestamp(info["gameCreation"] / 1000, UTC),
        "blue_won": slots[1]["win"],
        "seconds": info["gameDuration"],
        "bans": [b["championId"] for t in info.get("teams", []) for b in t.get("bans", [])],
        "picks": [
            [
                champions.spelled(slots[i]["championName"]),
                *(slots[i].get(f"{kind}DamageDealtToChampions", 0) for kind in DAMAGE),
                keystone(slots[i]),
                [n for k in range(6) if (n := slots[i].get(f"item{k}", 0))],
                numbers(slots[i]),
                page(slots[i]),
            ]
            for i in range(1, 11)
        ],
    }


def numbers(p: dict) -> list[int]:
    cs = p["totalMinionsKilled"] + p["neutralMinionsKilled"]
    return [p["kills"], p["deaths"], p["assists"], cs, p["goldEarned"], p.get("visionScore", 0)]


def keystone(p: dict) -> int | None:
    try:
        return p["perks"]["styles"][0]["selections"][0]["perk"]
    except KeyError, IndexError:
        return None


def page(p: dict) -> list[int]:
    """The whole rune page: four of the first tree, two of the second, three small ones."""
    try:
        runes = [s["perk"] for tree in p["perks"]["styles"] for s in tree["selections"]]
        return [*runes, *(p["perks"]["statPerks"][k] for k in ("offense", "flex", "defense"))]
    except KeyError:
        return []


def build(db: Session) -> None:
    """Works the tables out again."""
    games = db.execute(
        select(
            DraftGame.patch, DraftGame.blue_won, DraftGame.picks, DraftGame.seconds, DraftGame.bans
        ).where(DraftGame.picks.is_not(None))
    ).all()
    found, known = [tuple(g[:3]) for g in games], facts.current(db)
    data = champions.tables(found)
    data["usual"] = champions.usual([(g.seconds, g.picks) for g in games if g.seconds])
    if known:
        data["builds"] = champions.builds(found, known["items"], known["runes"])
        names = {c["key"]: name for name, c in known["champions"].items()}
        data["banned"] = champions.banned([g.bans for g in games if g.bans], names)
    made = {"games": len(games), "data": pack(data)}
    db.execute(
        insert(DraftTables)
        .values(id=1, **made)
        .on_conflict_do_update(index_elements=[DraftTables.id], set_=made)
    )
    db.commit()
