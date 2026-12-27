"""Database tables. Change these, then make a migration (see the README)."""

import uuid
from datetime import UTC, date, datetime
from enum import StrEnum

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    MetaData,
    SmallInteger,
    String,
    UniqueConstraint,
    column,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def now() -> datetime:
    return datetime.now(UTC)


class Role(StrEnum):
    VIEWER = "viewer"
    PLAYER = "player"
    COACH = "coach"
    OWNER = "owner"

    @property
    def rank(self) -> int:
        return list(Role).index(self)


class Position(StrEnum):
    TOP = "top"
    JUNGLE = "jungle"
    MID = "mid"
    BOT = "bot"
    SUPPORT = "support"


ROLE_CHECK = "role IN ('viewer', 'player', 'coach', 'owner')"


class Base(DeclarativeBase):
    metadata = MetaData(
        naming_convention={
            "ix": "ix_%(table_name)s_%(column_0_name)s",
            "uq": "uq_%(table_name)s_%(column_0_name)s",
            "ck": "ck_%(table_name)s_%(constraint_name)s",
            "fk": "fk_%(table_name)s_%(column_0_name)s",
            "pk": "pk_%(table_name)s",
        }
    )
    type_annotation_map = {datetime: DateTime(timezone=True)}


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        Index(
            "uq_users_riot_id",
            func.lower(column("riot_name")),
            func.lower(column("riot_tag")),
            unique=True,
            postgresql_where=text("held_by IS NULL"),
        ),
        Index(
            "uq_users_held_riot_id",
            "held_by",
            func.lower(column("riot_name")),
            func.lower(column("riot_tag")),
            unique=True,
            postgresql_where=text("held_by IS NOT NULL"),
        ),
        CheckConstraint("(discord_id IS NULL) <> (held_by IS NULL)", name="discord_or_held"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    # Empty for a friend who hasn't signed in yet. The group that added them holds their place.
    discord_id: Mapped[str | None] = mapped_column(String(32), unique=True)
    held_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("groups.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(100))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    riot_name: Mapped[str | None] = mapped_column(String(16))
    riot_tag: Mapped[str | None] = mapped_column(String(5))
    # Riot's own ID for the account. Empty until Riot has confirmed the Riot ID exists.
    # It belongs to one API key: a different key gets different ones.
    riot_puuid: Mapped[str | None] = mapped_column(String(78))
    accounts: Mapped[list[RiotAccount]] = relationship(viewonly=True, order_by="RiotAccount.name")

    @property
    def riot_id(self) -> str | None:
        return f"{self.riot_name}#{self.riot_tag}" if self.riot_name else None


class RiotAccount(Base):
    """Another account of somebody. Games on it count as theirs."""

    __tablename__ = "riot_accounts"
    __table_args__ = (
        Index(
            "uq_riot_accounts_riot_id",
            func.lower(column("name")),
            func.lower(column("tag")),
            unique=True,
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(16))
    tag: Mapped[str] = mapped_column(String(5))
    puuid: Mapped[str | None] = mapped_column(String(78))  # empty until Riot has confirmed it


class UserSession(Base):
    """A signed-in browser. Only a hash of its token is stored."""

    __tablename__ = "user_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), index=True
    )
    expires_at: Mapped[datetime] = mapped_column(index=True)
    user: Mapped[User] = relationship()


class Group(Base):
    """Any number of people who play together. Its data is kept apart from other groups."""

    __tablename__ = "groups"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(60))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    # When somebody last asked for new games, and when Riot was last asked.
    check_asked_at: Mapped[datetime | None]
    checked_at: Mapped[datetime | None]


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (CheckConstraint(ROLE_CHECK, name="role"),)

    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    role: Mapped[str] = mapped_column(String(10))
    group: Mapped[Group] = relationship()
    user: Mapped[User] = relationship()


class Team(Base):
    """Up to five people from one group, one in each position."""

    __tablename__ = "teams"
    __table_args__ = (UniqueConstraint("id", "group_id", name="uq_teams_id_group"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(30))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    places: Mapped[list[Place]] = relationship(viewonly=True)


class Place(Base):
    """Who plays a position in a team. The keys are the rules: one person for each position,
    nobody twice in a team, and only people from the team's own group."""

    __tablename__ = "places"
    __table_args__ = (
        CheckConstraint("position IN ('top', 'jungle', 'mid', 'bot', 'support')", name="position"),
        ForeignKeyConstraint(
            ["team_id", "group_id"],
            ["teams.id", "teams.group_id"],
            name="fk_places_team",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["group_id", "user_id"],
            ["memberships.group_id", "memberships.user_id"],
            name="fk_places_member",
            ondelete="CASCADE",
        ),
        UniqueConstraint("team_id", "user_id", name="uq_places_person"),
        Index("ix_places_member", "group_id", "user_id"),
    )

    team_id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    position: Mapped[str] = mapped_column(String(10), primary_key=True)
    group_id: Mapped[uuid.UUID]
    user_id: Mapped[uuid.UUID]


class Invite(Base):
    """A link that lets one person join a group. Only a hash of its token is stored."""

    __tablename__ = "invites"
    __table_args__ = (CheckConstraint(ROLE_CHECK, name="role"),)

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), index=True
    )
    role: Mapped[str] = mapped_column(String(10))
    expires_at: Mapped[datetime] = mapped_column(index=True)
    group: Mapped[Group] = relationship()


class Match(Base):
    """One game, stored once however many groups it belongs to."""

    __tablename__ = "matches"
    __table_args__ = (CheckConstraint("state IN ('waiting', 'ready', 'skipped')", name="state"),)

    id: Mapped[str] = mapped_column(String(20), primary_key=True)
    # Skipped: a remake, or Riot didn't say who played where. Kept so it isn't fetched again.
    state: Mapped[str] = mapped_column(String(10), default="waiting", index=True)
    played_at: Mapped[datetime | None]
    seconds: Mapped[int | None]
    patch: Mapped[str | None] = mapped_column(String(10))
    blue_won: Mapped[bool | None]
    # Riot's own answers, gzipped, so new statistics can be worked out without asking again.
    details: Mapped[bytes | None] = mapped_column(deferred=True)
    timeline: Mapped[bytes | None] = mapped_column(deferred=True)
    # What analysis.review.shrink made of them, and by which version. Empty if it couldn't.
    facts: Mapped[bytes | None] = mapped_column(deferred=True)
    facts_version: Mapped[int] = mapped_column(SmallInteger, default=0, server_default="0")
    players: Mapped[list[MatchPlayer]] = relationship(viewonly=True, order_by="MatchPlayer.slot")


class MatchPlayer(Base):
    __tablename__ = "match_players"
    __table_args__ = (CheckConstraint("slot BETWEEN 1 AND 10", name="slot"),)

    match_id: Mapped[str] = mapped_column(
        ForeignKey("matches.id", ondelete="CASCADE"), primary_key=True
    )
    # 1 to 5 is blue side from top to support, 6 to 10 is red side.
    slot: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    puuid: Mapped[str] = mapped_column(String(78), index=True)
    champion: Mapped[str] = mapped_column(String(30))
    kills: Mapped[int]
    deaths: Mapped[int]
    assists: Mapped[int]
    cs: Mapped[int]
    gold: Mapped[int]


class GroupMatch(Base):
    """A game a group played together, and on which side."""

    __tablename__ = "group_matches"

    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True
    )
    match_id: Mapped[str] = mapped_column(
        ForeignKey("matches.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    blue: Mapped[bool | None]  # empty until the game is imported
    match: Mapped[Match] = relationship()


class Goal(Base):
    """A habit a group practises for 20 games. The rule and the baseline never change."""

    __tablename__ = "goals"
    __table_args__ = (
        Index(
            "uq_goals_current", "group_id", unique=True, postgresql_where=text("ended_at IS NULL")
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), index=True
    )
    rule: Mapped[dict] = mapped_column(JSONB)
    base: Mapped[dict] = mapped_column(JSONB)  # holds puuids: never send it to a browser
    started_at: Mapped[datetime] = mapped_column(default=now)
    ended_at: Mapped[datetime | None]
    result: Mapped[dict | None] = mapped_column(JSONB)


class Note(Base):
    """What a coach wrote about a game, for the whole group."""

    __tablename__ = "notes"
    __table_args__ = (
        ForeignKeyConstraint(
            ["group_id", "match_id"],
            ["group_matches.group_id", "group_matches.match_id"],
            name="fk_notes_game",
            ondelete="CASCADE",
        ),
        Index("ix_notes_game", "group_id", "match_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID]
    match_id: Mapped[str] = mapped_column(String(20))
    author_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    minute: Mapped[int | None] = mapped_column(SmallInteger)
    text: Mapped[str] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    author: Mapped[User | None] = relationship()


class DraftGame(Base):
    """A ranked game from the ladder, only to learn how champions do. Never says who played."""

    __tablename__ = "draft_games"

    id: Mapped[str] = mapped_column(String(20), primary_key=True)
    patch: Mapped[str | None] = mapped_column(String(10))
    played_at: Mapped[datetime] = mapped_column(index=True)
    blue_won: Mapped[bool | None]
    seconds: Mapped[int | None]
    bans: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))  # champions, by Riot's key
    # When it was read from Riot. Empty for games read before this was kept, or loaded from a file.
    read_at: Mapped[datetime | None] = mapped_column(index=True, default=now)
    # Ten of [champion, physical, magic, true damage, main rune, items, [kills, deaths, assists,
    # CS, gold, vision], whole rune page] by slot. Early rows end sooner. Empty for a game that
    # can't be used.
    picks: Mapped[list | None] = mapped_column(JSONB(none_as_null=True))


class LadderPlayer(Base):
    """Someone whose recent games are still to be read. Deleted as soon as they are."""

    __tablename__ = "ladder_players"

    puuid: Mapped[str] = mapped_column(String(78), primary_key=True)
    region: Mapped[str] = mapped_column(String(5), server_default="SG2")


class DraftTables(Base):
    """What the draft page counts with, worked out from draft_games. One row."""

    __tablename__ = "draft_tables"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    games: Mapped[int]
    data: Mapped[bytes]


class Draft(Base):
    """A practice draft somebody saved for the group."""

    __tablename__ = "drafts"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), index=True
    )
    author_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(60))
    board: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(server_default=func.now())
    author: Mapped[User | None] = relationship()


class Plan(Base):
    """How a group wants to play a champion in one role, in its own words."""

    __tablename__ = "plans"
    __table_args__ = (CheckConstraint("seat BETWEEN 0 AND 4", name="seat"),)

    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True
    )
    champion: Mapped[str] = mapped_column(String(30), primary_key=True)
    seat: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    text: Mapped[str] = mapped_column(String(1000))
    author_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    changed_at: Mapped[datetime] = mapped_column(default=now)
    author: Mapped[User | None] = relationship()


class SoloGame(Base):
    """One person's Solo Queue game, to compare with how they play in the group."""

    __tablename__ = "solo_games"

    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    match_id: Mapped[str] = mapped_column(String(20), primary_key=True)
    puuid: Mapped[str] = mapped_column(String(78))  # whose it was, if they change their Riot ID
    played_at: Mapped[datetime]
    seconds: Mapped[int]
    # Everything from here on is empty for a remake, which is only kept so it isn't fetched again.
    seat: Mapped[int | None] = mapped_column(SmallInteger)  # 0 is top, 4 is support
    champion: Mapped[str | None] = mapped_column(String(30))
    won: Mapped[bool | None]
    kills: Mapped[int | None]
    deaths: Mapped[int | None]
    assists: Mapped[int | None]
    cs: Mapped[int | None]
    gold: Mapped[int | None]
    team_kills: Mapped[int | None]


class ScoutReport(Base):
    """What a Clash team or an agreed opponent has been playing. Deleted after two weeks."""

    __tablename__ = "scout_reports"
    __table_args__ = (CheckConstraint("state IN ('waiting', 'ready', 'failed')", name="state"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), index=True
    )
    author_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(60))
    asked: Mapped[dict] = mapped_column(JSONB)
    state: Mapped[str] = mapped_column(String(10), default="waiting")
    problem: Mapped[str | None] = mapped_column(String(200))
    result: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(default=now)
    expires_at: Mapped[datetime] = mapped_column(index=True)


class Share(Base):
    """A read-only copy of one review that anybody with the link can open. Only a hash of the
    link's token is stored. A copy, so nothing that changes later can leak out through it."""

    __tablename__ = "shares"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), index=True
    )
    match_id: Mapped[str] = mapped_column(String(20))
    author_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    names: Mapped[bool]
    page: Mapped[bytes] = mapped_column(deferred=True)
    created_at: Mapped[datetime] = mapped_column(default=now)
    expires_at: Mapped[datetime] = mapped_column(index=True)
    author: Mapped[User | None] = relationship()


class Recap(Base):
    """Where a group's session recaps go on Discord. The address lets anybody post there, so it is
    never sent to a browser."""

    __tablename__ = "recaps"

    group_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True
    )
    url: Mapped[str] = mapped_column(String(250))
    channel: Mapped[str] = mapped_column(String(100))
    done_until: Mapped[datetime]  # games up to here have had their recap
    problem: Mapped[str | None] = mapped_column(String(10))


class GameFacts(Base):
    """What Riot publishes about champions, items and runes on the newest patch. One row."""

    __tablename__ = "game_facts"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    version: Mapped[str] = mapped_column(String(15))
    checked_at: Mapped[datetime]
    data: Mapped[bytes]


class ProTables(Base):
    """How professionals play and build, counted from Leaguepedia. One row."""

    __tablename__ = "pro_tables"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    checked_at: Mapped[datetime]
    games: Mapped[int]
    data: Mapped[bytes]


class ChinaTables(Base):
    """How champions do on the Chinese super server, from Tencent's champion page. One row."""

    __tablename__ = "china_tables"

    id: Mapped[int] = mapped_column(SmallInteger, primary_key=True, autoincrement=False)
    checked_at: Mapped[datetime]
    day: Mapped[date]
    patch: Mapped[str] = mapped_column(String(10))
    data: Mapped[dict] = mapped_column(JSONB)


class Question(Base):
    """That somebody asked the match assistant something. Never the words."""

    __tablename__ = "questions"

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    asked_at: Mapped[datetime] = mapped_column(default=now, index=True)


class RiotPace(Base):
    """When the next request to one of Riot's servers may start. Shared by every process."""

    __tablename__ = "riot_pace"

    server: Mapped[str] = mapped_column(String(10), primary_key=True)
    next_at: Mapped[datetime]
    # Why the last request failed: "refused" (the key) or "down". Empty when it worked.
    problem: Mapped[str | None] = mapped_column(String(10))
