"""What somebody can do with their own data: take it with them, or have it deleted."""

import uuid

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from synergy.analysis.champions import spelled
from synergy.models import (
    Draft,
    Group,
    GroupMatch,
    Match,
    MatchPlayer,
    Membership,
    Note,
    Place,
    Plan,
    Question,
    RiotAccount,
    Role,
    Share,
    SoloGame,
    Team,
    User,
    UserSession,
    now,
)


def export(db: Session, user: User) -> dict:
    """Everything we keep that is about this person or was written by them."""

    def rows(query, *names: str) -> list[dict]:
        return [dict(zip(names, r, strict=True)) for r in db.execute(query)]

    puuids = [user.riot_puuid] + [a.puuid for a in user.accounts]
    return {
        "made_at": now(),
        "you": {
            "name": user.name,
            "discord_id": user.discord_id,
            "riot_id": user.riot_id,
            "riot_puuid": user.riot_puuid,
            "joined_at": user.created_at,
        },
        "other_accounts": [
            {"riot_id": f"{a.name}#{a.tag}", "riot_puuid": a.puuid} for a in user.accounts
        ],
        "groups": rows(
            select(Group.name, Membership.role).join(Group).where(Membership.user_id == user.id),
            "name",
            "role",
        ),
        "teams": rows(
            select(Team.name, Place.position)
            .join(Team, Team.id == Place.team_id)
            .where(Place.user_id == user.id),
            "name",
            "position",
        ),
        "signed_in_until": list(
            db.scalars(select(UserSession.expires_at).where(UserSession.user_id == user.id))
        ),
        "notes": rows(
            select(Note.match_id, Note.minute, Note.text, Note.created_at).where(
                Note.author_id == user.id
            ),
            "game",
            "minute",
            "text",
            "at",
        ),
        "plans": rows(
            select(Plan.champion, Plan.seat, Plan.text, Plan.changed_at).where(
                Plan.author_id == user.id
            ),
            "champion",
            "seat",
            "text",
            "at",
        ),
        "drafts": rows(
            select(Draft.name, Draft.board, Draft.created_at).where(Draft.author_id == user.id),
            "name",
            "board",
            "at",
        ),
        "share_links": rows(
            select(Share.match_id, Share.names, Share.expires_at).where(Share.author_id == user.id),
            "game",
            "shows_names",
            "until",
        ),
        "questions_asked_at": list(
            db.scalars(select(Question.asked_at).where(Question.user_id == user.id))
        ),
        "flex_games": [
            {"game": m, "at": at, "champion": spelled(c), "kills": k, "deaths": d, "assists": a}
            for m, at, c, k, d, a in db.execute(
                select(
                    Match.id,
                    Match.played_at,
                    MatchPlayer.champion,
                    MatchPlayer.kills,
                    MatchPlayer.deaths,
                    MatchPlayer.assists,
                )
                .join(MatchPlayer)
                .where(MatchPlayer.puuid.in_([p for p in puuids if p]))
                .order_by(Match.played_at)
            )
        ],
        "solo_games": rows(
            select(SoloGame.match_id, SoloGame.played_at, SoloGame.champion, SoloGame.won)
            .where(SoloGame.user_id == user.id)
            .order_by(SoloGame.played_at),
            "game",
            "at",
            "champion",
            "won",
        ),
    }


def leave(db: Session, member: Membership) -> None:
    """Out of one group. An owner who leaves hands it to somebody else who has signed in. If there
    is nobody, the group goes too."""
    group_id, user_id = member.group_id, member.user_id
    db.execute(select(Group.id).where(Group.id == group_id).with_for_update())
    others = db.scalars(
        select(Membership)
        .join(User)
        .where(
            Membership.group_id == group_id,
            Membership.user_id != user_id,
            User.discord_id.is_not(None),
        )
        .order_by(User.created_at, User.id)
    ).all()
    db.delete(member)
    if not others:
        db.execute(delete(Group).where(Group.id == group_id))
    elif member.role == Role.OWNER and not any(m.role == Role.OWNER for m in others):
        max(others, key=lambda m: Role(m.role).rank).role = Role.OWNER
    db.flush()


def forget(db: Session, user: User) -> None:
    """Deletes the person and what only they needed. Notes and drafts stay, without their name."""
    for member in db.scalars(select(Membership).where(Membership.user_id == user.id)).all():
        leave(db, member)
    db.execute(delete(Share).where(Share.author_id == user.id))
    db.execute(delete(User).where(User.id == user.id))
    db.commit()


def remove_unused_games(db: Session) -> None:
    """Games that no group has any more."""
    kept = select(GroupMatch.match_id).where(GroupMatch.match_id == Match.id)
    db.execute(delete(Match).where(~kept.exists()))


def held_count(db: Session, user_id: uuid.UUID) -> int:
    return db.scalar(select(func.count()).where(RiotAccount.user_id == user_id))
