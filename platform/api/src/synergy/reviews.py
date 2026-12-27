"""Reviews and trends of a group's games, for the pages, share links and Discord recaps."""

import uuid
from datetime import datetime

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload, undefer

from synergy import collect, facts, pros
from synergy.analysis import review
from synergy.analysis.champions import measured, spelled
from synergy.analysis.trends import trends
from synergy.analysis.twins import twins
from synergy.games import confirmed, unpack, usable
from synergy.models import DraftTables, GroupMatch, Match, ProTables


def ready_games(group_id: uuid.UUID):
    """The IDs of the games that have a review."""
    return (
        select(GroupMatch.match_id)
        .join(Match)
        .where(
            GroupMatch.group_id == group_id, GroupMatch.blue.is_not(None), Match.facts.is_not(None)
        )
    )


def sides(db: Session, group_id: uuid.UUID, people: dict, until: datetime | None = None) -> dict:
    """The group's reviewed games by ID, oldest first, seen from its side."""
    query = (
        select(Match, GroupMatch.blue)
        .join(GroupMatch)
        .where(
            GroupMatch.group_id == group_id, GroupMatch.blue.is_not(None), Match.facts.is_not(None)
        )
        .options(undefer(Match.facts), selectinload(Match.players))
        .order_by(Match.played_at, Match.id)
    )
    if until:
        query = query.where(Match.played_at <= until)
    out = {}
    for match, blue in db.execute(query):
        ours = [p for p in match.players if (p.slot <= 5) == blue]
        five = [str(people[p.puuid].id) if p.puuid in people else None for p in ours]
        out[match.id] = review.side(unpack(match.facts), blue, five)
    return out


def review_of(db: Session, group_id: uuid.UUID, match_id: str) -> dict | None:
    """The review of one game, or None if there isn't one."""
    match = db.scalar(
        select(Match)
        .join(GroupMatch)
        .where(
            GroupMatch.group_id == group_id,
            GroupMatch.blue.is_not(None),
            Match.id == match_id,
            Match.facts.is_not(None),
        )
        .options(undefer(Match.details))
    )
    if not match:
        return None
    people = confirmed(db, group_id)
    names = {str(u.id): u.name for u in people.values()}
    earlier = sides(db, group_id, people, match.played_at)
    game = earlier.pop(match.id)
    past = [row for g in earlier.values() for row in review.game_rows(g)]
    page = review.page(review.prepare(game, past))
    blue = db.scalar(
        select(GroupMatch.blue).where(
            GroupMatch.group_id == group_id, GroupMatch.match_id == match_id
        )
    )
    beside = compared(db, match, blue)
    for seat, p in enumerate(page["players"]):
        p["member"] = names.get(p.pop("person"))
        p |= beside[seat]
    return {"id": match.id, "played_at": match.played_at, "patch": match.patch, **page}


# What each number is called, how it is written, and whether more of it is better.
RANKED = {
    "cs": ("CS a minute", "{:.1f}", True),
    "farm": ("Share of the team's CS", "{:.0%}", None),
    "gold": ("Gold a minute", "{:.0f}", True),
    "part": ("Part in kills", "{:.0%}", True),
    "deaths": ("Deaths in 10 minutes", "{:.1f}", False),
    "vision": ("Vision score a minute", "{:.2f}", True),
}
SUPPORT = 4


def compared(db: Session, match: Match, blue: bool) -> list[dict]:
    """Our five beside ranked players in the same role, and what they built beside what others
    build on that champion. Empty lists until enough ranked games are in."""
    made, known = db.get(DraftTables, 1), facts.current(db)
    data = unpack(made.data) if made else {}
    slots = usable(unpack(match.details))
    five = [slots[i] for i in (range(1, 6) if blue else range(6, 11))]
    rows = [collect.numbers(p) for p in five]
    out = []
    for seat, p in enumerate(five):
        others = data.get("usual", {}).get(str(seat))
        mine = measured(match.seconds, seat, rows)
        ranked = []
        for key, (label, form, more) in RANKED.items() if others else ():
            if key in ("farm", "cs") and seat == SUPPORT:
                continue  # they aren't there to farm
            under = round(float(np.interp(mine[key], others[key], range(0, 101, 5))))
            usual = form.format(others[key][10])
            better = None if more is None else under if more else 100 - under
            ranked.append(
                {"label": label, "you": form.format(mine[key]), "usual": usual, "better": better}
            )
        build = data.get("builds", {}).get(f"{spelled(p['championName'])}|{seat}")
        often = dict(build["items"]) if build else {}
        names = [known["items"].get(str(p.get(f"item{k}"))) for k in range(6)] if known else []
        items = [
            {"name": n, "often": round(100 * often[n] / build["games"]) if n in often else None}
            for n in dict.fromkeys(names)
            if n
        ]
        missing = [n for n in list(often)[:3] if n not in names] if items else []
        out.append({"ranked": ranked, "items": items, "usual_items": missing})
    return out


seen: dict[uuid.UUID, tuple[tuple, dict]] = {}  # the last answer for each group: it takes seconds


def trends_of(db: Session, group_id: uuid.UUID) -> dict:
    """What repeats across the group's games."""
    people = confirmed(db, group_id)
    names = {str(u.id): u.name for u in people.values()}
    ready = db.scalars(ready_games(group_id))
    key = (
        review.VERSION,
        tuple(sorted(ready)),
        tuple(sorted(people)),
        tuple(sorted(names.items())),
        db.scalar(select(ProTables.checked_at)),
    )
    kept = seen.get(group_id)
    if kept and kept[0] == key:
        return kept[1]
    games = sides(db, group_id, people)
    found, by = trends(games), pros.current(db)["players"]
    like = twins(list(games.values()), by) if by and "players" in found else {}
    for p in found.get("players", []):
        p["twin"] = like.get(p["person"])
        for w in p["twin"]["watch"] if p["twin"] else ():
            w["champion_name"] = review.champion(w["champion"])
        p["id"] = p.pop("person")
        p["member"] = names[p["id"]]
    for s in found.get("sessions", []):
        for p in s["players"]:
            p["member"] = names[p.pop("person")]
    found["patch"] = db.scalar(
        select(Match.patch)
        .join(GroupMatch)
        .where(GroupMatch.group_id == group_id, Match.patch.is_not(None))
        .order_by(Match.played_at.desc())
        .limit(1)
    )
    seen[group_id] = (key, found)
    return found
