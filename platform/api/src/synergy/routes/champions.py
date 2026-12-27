"""Everything about one champion: facts, builds, how it went for the group, and the group's plan."""

import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import Integer, cast, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, joinedload

from synergy import facts, pros
from synergy.analysis.champions import spelled
from synergy.db import get_db
from synergy.games import unpack
from synergy.models import (
    DraftTables,
    GroupMatch,
    Match,
    MatchPlayer,
    Membership,
    Plan,
    Role,
    now,
)
from synergy.reviews import trends_of
from synergy.routes.drafts import Champion, Played, champions_played
from synergy.routes.live import Build, Sheet, known, sheets
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/champions", tags=["champions"])
MOST = 500  # plans in a group
Seat = Annotated[int, Field(ge=0, le=4)]
Text = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]


class PlanIn(BaseModel):
    text: Text


class PlanOut(BaseModel):
    champion: str
    seat: int
    text: str
    author: str | None
    changed_at: datetime


class Record(BaseModel):
    games: int
    wins: int  # the group's


class Start(BaseModel):
    patch: str
    champions: list[tuple[str, str]]
    plans: list[PlanOut]


class ProBuild(Build):
    wins: int
    by: list[tuple[str, int]]  # who played it most


class Page(BaseModel):
    sheet: Sheet
    builds: list[Build]  # one for each role with enough games
    pros: list[ProBuild]
    played: dict[uuid.UUID, list[Played]]  # by our own people
    against: Record


class Bans(BaseModel):
    ranked: list[tuple[str, float]]  # percent of ranked games
    ours: list[tuple[str, int]]  # games
    games: int  # ours


class Help(BaseModel):
    """For the sheet you take into a game."""

    builds: dict[str, dict]  # by "champion|seat"
    work: dict[uuid.UUID, str]  # what each person most often has to work on
    items: dict[str, dict] = {}  # picture and price by name
    trees: list[dict] = []


def show(p: Plan) -> PlanOut:
    return PlanOut(
        champion=p.champion,
        seat=p.seat,
        text=p.text,
        author=p.author.name if p.author else None,
        changed_at=p.changed_at,
    )


def tables(db: Session) -> dict:
    made = db.get(DraftTables, 1)
    return unpack(made.data) if made else {}


@router.get("")
def start(member: Membership = Depends(group_member()), db: Session = Depends(get_db)) -> Start:
    found = known(db)
    plans = db.scalars(
        select(Plan)
        .where(Plan.group_id == member.group_id)
        .options(joinedload(Plan.author))
        .order_by(Plan.champion, Plan.seat)
    )
    return Start(
        patch=facts.patch(db),
        champions=sorted(
            ((spelled(c), f["name"]) for c, f in found["champions"].items()), key=lambda c: c[1]
        ),
        plans=[show(p) for p in plans],
    )


@router.get("/bans")
def show_bans(member: Membership = Depends(group_member()), db: Session = Depends(get_db)) -> Bans:
    """What gets banned most: in ranked games, and by this group."""
    names = {c["key"]: spelled(name) for name, c in known(db)["champions"].items()}
    count: dict[str, int] = {}
    games = 0
    for saved, blue in db.execute(
        select(Match.details, GroupMatch.blue)
        .join(GroupMatch)
        .where(
            GroupMatch.group_id == member.group_id,
            GroupMatch.blue.is_not(None),
            Match.details.is_not(None),
        )
    ):
        games += 1
        for team in unpack(saved)["info"].get("teams", []):
            if (team["teamId"] == 100) == blue:
                for c in {b["championId"] for b in team.get("bans", [])}:
                    if c in names:
                        count[names[c]] = count.get(names[c], 0) + 1
    ours = sorted(count.items(), key=lambda x: (-x[1], x[0]))[:20]
    return Bans(ranked=tables(db).get("banned", []), ours=ours, games=games)


@router.get("/help")
def show_help(member: Membership = Depends(group_member()), db: Session = Depends(get_db)) -> Help:
    players = trends_of(db, member.group_id).get("players", [])
    most = {}
    for p in sorted(players, key=lambda p: p["games"]):  # the role they play most comes last
        if p["work"]:
            most[p["id"]] = p["work"][0]["tip"]
    found = facts.current(db)  # without it, the builds still show as words
    return Help(
        builds=tables(db).get("builds", {}),
        work=most,
        items=facts.shop(found) if found else {},
        trees=facts.trees(found) if found else [],
    )


@router.get("/{champion}")
def show_champion(
    champion: Champion,
    member: Membership = Depends(group_member()),
    db: Session = Depends(get_db),
) -> Page:
    sheet = sheets(db, known(db), [champion])[0]
    builds = tables(db).get("builds", {})
    by = pros.current(db)["builds"]
    ours = champions_played(db, member.group_id)
    names = {champion, "FiddleSticks"} if champion == "Fiddlesticks" else {champion}
    lost = Match.blue_won != GroupMatch.blue
    games, losses = db.execute(
        select(func.count(), func.coalesce(func.sum(cast(lost, Integer)), 0))
        .select_from(MatchPlayer)
        .join(Match, Match.id == MatchPlayer.match_id)
        .join(GroupMatch, GroupMatch.match_id == Match.id)
        .where(
            GroupMatch.group_id == member.group_id,
            GroupMatch.blue != (MatchPlayer.slot <= 5),
            Match.state == "ready",
            MatchPlayer.champion.in_(names),
        )
    ).one()
    return Page(
        sheet=sheet,
        builds=[Build(seat=s, **builds[k]) for s in range(5) if (k := f"{champion}|{s}") in builds],
        pros=[ProBuild(seat=s, **by[k]) for s in range(5) if (k := f"{champion}|{s}") in by],
        played={
            who: mine
            for who, rows in ours.items()
            if (mine := [r for r in rows if r.champion == champion])
        },
        against=Record(games=games, wins=games - losses),
    )


@router.put("/{champion}/plans/{seat}")
def write_plan(
    champion: Champion,
    seat: Seat,
    body: PlanIn,
    member: Membership = Depends(group_member(Role.PLAYER)),
    db: Session = Depends(get_db),
) -> PlanOut | None:
    """Anybody who plays here can write or change a plan. An empty one is deleted."""
    if champion not in {spelled(c) for c in known(db)["champions"]}:
        raise HTTPException(422, f"There is no champion called {champion}")
    key = {"group_id": member.group_id, "champion": champion, "seat": seat}
    old = db.get(Plan, tuple(key.values()))
    if not body.text:
        if old:
            db.delete(old)
            db.commit()
        return None
    have = select(func.count()).where(Plan.group_id == member.group_id)
    if not old and db.scalar(have) >= MOST:
        raise HTTPException(409, f"A group can keep {MOST} plans. Delete one first.")
    new = {"text": body.text, "author_id": member.user_id, "changed_at": now()}
    db.execute(
        insert(Plan)
        .values(**key, **new)
        .on_conflict_do_update(index_elements=["group_id", "champion", "seat"], set_=new)
    )
    db.commit()
    db.expire_all()
    return show(db.get_one(Plan, tuple(key.values())))
