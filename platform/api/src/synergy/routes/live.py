"""The match assistant: the champions in a game, what Riot says about them, and a chat that also
helps in drafts."""

import secrets
from collections.abc import Callable
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy.orm import Session

from synergy import assistant, china, coach, facts, mobalytics, reddit, riot
from synergy.analysis.champions import spelled
from synergy.config import get_settings
from synergy.db import get_db
from synergy.games import unpack
from synergy.models import DraftTables, Membership, Role
from synergy.routes.drafts import Champion
from synergy.security import group_member

router = APIRouter(prefix="/groups/{group_id}/live", tags=["live"])
player = group_member(Role.PLAYER)
PLATFORM = "sg2"

Five = Annotated[list[Champion], Field(max_length=5)]


class Found(BaseModel):
    ours: list[str]
    theirs: list[str]
    me: str | None


Seat = Annotated[int, Field(ge=0, le=4)]


class Idea(BaseModel):
    """A pick the draft board suggests right now."""

    champion: Champion
    seat: Seat
    win: Annotated[float, Field(ge=0, le=100)]


class Board(BaseModel):
    """Where a draft stands. Without it, the question is about a game."""

    side: Literal["blue", "red"]
    turn: Literal["our ban", "their ban", "our pick", "their pick", "done"]
    bans: Annotated[list[Champion], Field(max_length=10)] = []
    ideas: Annotated[list[Idea], Field(max_length=6)] = []
    ban_ideas: Annotated[list[Champion], Field(max_length=6)] = []
    seat: Seat | None = None  # the role the player has


class Teams(BaseModel):
    ours: Five = []
    theirs: Five = []
    me: Champion | None = None
    seats: Annotated[dict[Champion, Seat], Field(max_length=10)] = {}
    draft: Board | None = None


class Enemies(BaseModel):
    theirs: Annotated[list[Champion], Field(min_length=1, max_length=5)]


class Said(BaseModel):
    role: Literal["user", "assistant"]
    content: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class Asked(Teams):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=400)]
    before: Annotated[list[Said], Field(max_length=6)] = []


class Ability(BaseModel):
    key: str
    name: str
    text: str
    cooldown: str | None


class Build(BaseModel):
    """What people had, in the role this champion is played most. Not what wins."""

    seat: int
    games: int
    runes: list[tuple[str, int]]
    items: list[tuple[str, int]]


class Sheet(BaseModel):
    champion: str
    name: str
    tags: list[str]
    abilities: list[Ability]
    tips: list[str]
    damage: tuple[int, int, int] | None  # physical, magic and true, in percent, from ranked games
    build: Build | None


class Start(BaseModel):
    patch: str
    chat: bool
    champions: list[tuple[str, str]]  # Riot's ID and the name people know


def known(db: Session) -> dict:
    found = facts.current(db)
    if not found:
        raise HTTPException(503, "Champion facts are still being fetched. Try again in a minute.")
    return found


def sheets(db: Session, all_facts: dict, wanted: list[str]) -> list[Sheet]:
    made, damage = db.get(DraftTables, 1), {}
    for row in unpack(made.data)["rows"] if made else []:
        # Averages for each role, weighed by games.
        total = damage.setdefault(row[0], [0, 0, 0])
        for i in range(3):
            total[i] += row[6][i] * row[5]
    builds = unpack(made.data).get("builds", {}) if made else {}
    out = []
    for c in wanted:
        fact = all_facts["champions"].get(c)
        if not fact:
            raise HTTPException(422, f"There is no champion called {c}")
        dealt = damage.get(c)
        all_of_it = sum(dealt) if dealt else 0
        out.append(
            Sheet(
                champion=c,
                name=fact["name"],
                tags=fact["tags"],
                tips=fact["tips"],
                abilities=fact["spells"],
                damage=[round(100 * d / all_of_it) for d in dealt] if all_of_it else None,
                build=max(
                    ({"seat": s, **builds[k]} for s in range(5) if (k := f"{c}|{s}") in builds),
                    key=lambda b: b["games"],
                    default=None,
                ),
            )
        )
    return out


def written(version: str, teams: Teams, them: list[Sheet], us: list[Sheet]) -> str:
    """The fact sheet the chat may use. No names of people, only champions."""

    def one(s: Sheet, enemy: bool = True) -> str:
        lines = [f"## {s.name} ({', '.join(s.tags)})"]
        if s.damage:
            p, m, t = s.damage
            lines.append(f"Damage in ranked games: {p}% physical, {m}% magic, {t}% true.")
        for a in s.abilities:
            wait = f" Cooldown by rank, in seconds: {a.cooldown}." if a.cooldown else ""
            lines.append(f"- {a.key}, {a.name}: {a.text}{wait}")
        if enemy:  # tips against your own champion get told back as if the enemy had it
            lines += [f"- Riot's tip against it: {t}" for t in s.tips]
        return "\n".join(lines)

    mine = next((s for s in us if s.champion == teams.me), None)
    # The model only reads what is new since the last question. Friends in one game share the
    # start, so what differs between them comes last. Teammates are only named, to keep it short.
    parts = [f"Patch {version}."]
    if them:
        parts += ["# Enemy team", *map(one, sorted(them, key=lambda s: s.name))]
    else:
        parts += ["No enemy champions are known yet."]
    if us:
        parts += ["# The player's team", ", ".join(sorted(s.name for s in us)) + "."]
    if mine:
        parts += [f"The player is on {mine.name}.", one(mine, enemy=False)]
    elif us or them:
        parts += ["We don't know which champion the player is on."]
    return "\n\n".join(parts)


@router.post("/find")
def find_game(member: Membership = Depends(player), db: Session = Depends(get_db)) -> Found:
    """The champions in your own game. Who plays them is never passed on."""
    me = member.user.riot_puuid
    if not me:
        raise HTTPException(409, "Add your Riot ID first, and wait until Riot has confirmed it.")
    champions = {c["key"]: name for name, c in known(db)["champions"].items()}
    others = [a.puuid for a in member.user.accounts if a.puuid]
    db.commit()  # don't hold a transaction open while waiting for Riot
    mine, game = [me, *others], None
    try:
        for me in mine:
            path = f"/lol/spectator/v5/active-games/by-summoner/{me}"
            if game := riot.get(PLATFORM, path, patience=5):
                break
    except (riot.Unanswered, riot.Misunderstood) as error:
        raise HTTPException(503, "Riot didn't answer. Enter the champions yourself.") from error
    people = (game or {}).get("participants", [])
    mine = next((p for p in people if p.get("puuid") == me), None)
    if not mine:
        raise HTTPException(
            404,
            "Riot doesn't show you in a game yet. Try again in a minute, or enter the champions.",
        )

    def side(ours: bool) -> list[str]:
        team = [p for p in people if (p["teamId"] == mine["teamId"]) == ours]
        return [spelled(champions[p["championId"]]) for p in team if p["championId"] in champions]

    return Found(ours=side(True), theirs=side(False), me=champions.get(mine["championId"]))


@router.get("")
def start(member: Membership = Depends(group_member()), db: Session = Depends(get_db)) -> Start:
    found = known(db)
    return Start(
        patch=facts.patch(db),
        chat=Role(member.role).rank >= Role.PLAYER.rank and assistant.ready(),
        champions=sorted(
            ((spelled(c), f["name"]) for c, f in found["champions"].items()), key=lambda c: c[1]
        ),
    )


@router.post("/sheet")
def show_sheet(
    body: Enemies, member: Membership = Depends(group_member()), db: Session = Depends(get_db)
) -> list[Sheet]:
    found = known(db)
    return sheets(db, found, body.theirs)


def need_model() -> None:
    if not get_settings().assistant_model:
        raise HTTPException(409, "The chat is switched off on this server.")


def sheet_for(db: Session, teams: Teams) -> str:
    found = known(db)
    them, us = sheets(db, found, teams.theirs), sheets(db, found, teams.ours)
    return written(found["version"], teams, them, us)


def on(teams: Teams, champion: str) -> str:
    seat = teams.seats.get(champion)
    return "" if seat is None else f" {coach.SEATS[seat]}"


def board_said(name: Callable[[str], str], teams: Teams) -> str:
    """The draft in words. It changes with every pick, so it goes with the question."""
    if not (board := teams.draft):
        return "This is about a game that is starting or running."
    ours = ", ".join(name(c) + on(teams, c) for c in teams.ours)
    theirs = ", ".join(name(c) + on(teams, c) for c in teams.theirs)
    taken = {teams.seats[c] for c in teams.ours if c in teams.seats}
    left = ", ".join(s for i, s in enumerate(coach.SEATS) if i not in taken)
    lines = [
        f"A draft is running. The player's team is on {board.side} side. Now: {board.turn}.",
        f"Our picks: {ours or 'none yet'}. Their picks: {theirs or 'none yet'}.",
        f"Roles we still have to pick: {left or 'none'}.",
    ]
    if board.seat is not None:
        lines.append(f"The player plays {coach.SEATS[board.seat]}.")
    if board.bans:
        lines.append(f"Banned, so nobody can pick them: {', '.join(map(name, board.bans))}.")
    if board.ideas:
        said = ", ".join(
            f"{name(i.champion)} {coach.SEATS[i.seat]} ({i.win:.1f}% to win)" for i in board.ideas
        )
        lines.append(f"The board's suggestions now, best first: {said}.")
    if board.ban_ideas:
        lines.append(f"The board's suggested bans: {', '.join(map(name, board.ban_ideas))}.")
    return "\n".join(lines)


def coach_for(db: Session) -> coach.Coach:
    made, there = db.get(DraftTables, 1), china.current(db)
    return coach.Coach(known(db), unpack(made.data) if made else None, there and there.data)


def build_for(db: Session, body: Asked) -> tuple[str, dict] | None:
    """What Mobalytics says about the champion in question, and where."""
    if not mobalytics.ready():
        return None
    coached = coach_for(db)
    before = next((m.content for m in reversed(body.before) if m.role == "user"), "")
    wanted = coached.build_wanted(body.question, before, body.theirs, body.me, dict(body.seats))
    db.commit()  # so the database isn't kept waiting for Mobalytics
    if not wanted or not (made := mobalytics.build(*wanted)):
        return None
    name, seat = coached.name(wanted[0]), coach.SEATS[wanted[1]]
    page = mobalytics.PAGE.format(mobalytics.slug(wanted[0]))
    source = {"title": f"{name} {seat} on Mobalytics", "url": page}
    return mobalytics.told(name, seat, made, coached.facts), source


def facts_for(db: Session, body: Asked) -> str:
    coached = coach_for(db)
    before = next((m.content for m in reversed(body.before) if m.role == "user"), "")
    found = coached.look_up(
        body.question,
        before,
        body.ours,
        body.theirs,
        body.me,
        known=dict(body.seats),
        ideas=[(i.champion, i.seat) for i in body.draft.ideas] if body.draft else [],
    )
    mood = coach.voice(body.question, secrets.choice)
    return f"{board_said(coached.name, body)}\n{found}\n{mood}"


@router.post("/ready", status_code=202)
def get_ready(
    body: Teams, member: Membership = Depends(player), db: Session = Depends(get_db)
) -> None:
    """Called when the enemy champions are known, so the first answer comes sooner."""
    need_model()
    assistant.read_ahead(assistant.prompt(sheet_for(db, body)))


class Source(BaseModel):
    title: str
    url: str


class Answer(BaseModel):
    answer: str
    sources: list[Source] = []
    pictures: dict[str, str] = {}  # of what the answer names


def posts_for(db: Session, body: Asked) -> list[dict]:
    if not reddit.ready():
        return []
    before = next((m.content for m in reversed(body.before) if m.role == "user"), "")
    champions = known(db)["champions"]
    names, topic = coach.subject(body.question, before, champions, body.theirs, body.me)
    db.commit()  # so the database isn't kept waiting for Reddit
    return reddit.search(names, topic)


@router.post("/ask")
def ask(body: Asked, member: Membership = Depends(player), db: Session = Depends(get_db)) -> Answer:
    need_model()
    talk = [m.model_dump() for m in body.before] + [{"role": "user", "content": body.question}]
    if [m["role"] for m in talk] != ["user", "assistant"] * (len(talk) // 2) + ["user"]:
        raise HTTPException(422, "The conversation is out of order.")
    try:
        found, posts = facts_for(db, body), posts_for(db, body)
        sources = [Source(title=p["title"], url=p["url"]) for p in posts]
        if built := build_for(db, body):
            found += f"\n{built[0]}"
            sources.insert(0, Source(**built[1]))
        if posts:
            found += f"\n{reddit.told(posts)}"
        talk = assistant.with_facts(talk, found)
        said = assistant.ask(db, member.user_id, sheet_for(db, body), talk)
        return Answer(answer=said, sources=sources, pictures=facts.pictured(said, known(db)))
    except assistant.Unavailable as error:
        raise HTTPException(503, str(error)) from error
