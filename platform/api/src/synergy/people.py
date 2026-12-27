"""Friends whose Riot ID is in a group before they have signed in.

Each is a user without a Discord account, held by one group. They can be in teams, and their
games count. When a member of that group saves the same Riot ID, the member takes their place.
"""

import logging
import uuid

from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.orm import Session, aliased

from synergy import riot
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.models import Group, Membership, Place, RiotAccount, Role, User

log = logging.getLogger(__name__)


def same_account(name: str, tag: str, puuid: str | None = None):
    """Riot IDs ignore capitals. A renamed account still has the same puuid."""
    same_name = and_(
        func.lower(User.riot_name) == func.lower(name), func.lower(User.riot_tag) == func.lower(tag)
    )
    return or_(same_name, User.riot_puuid == puuid) if puuid else same_name


def in_group(db: Session, group_id: uuid.UUID, account: riot.Account) -> User | None:
    return db.scalar(
        select(User)
        .join(Membership)
        .where(
            Membership.group_id == group_id,
            or_(
                same_account(account.name, account.tag, account.puuid),
                User.id.in_(select(RiotAccount.user_id).where(same_other(account))),
            ),
        )
        .limit(1)
    )


def same_other(account: riot.Account):
    """The same, among people's other accounts."""
    same_name = and_(
        func.lower(RiotAccount.name) == func.lower(account.name),
        func.lower(RiotAccount.tag) == func.lower(account.tag),
    )
    return or_(same_name, RiotAccount.puuid == account.puuid) if account.puuid else same_name


def used_by_others(db: Session, user: User, account: riot.Account) -> bool:
    """Whether somebody who has signed in already has this account."""
    return bool(
        db.scalar(
            select(User.id)
            .where(
                User.id != user.id,
                User.discord_id.is_not(None),
                or_(
                    same_account(account.name, account.tag, account.puuid),
                    User.id.in_(select(RiotAccount.user_id).where(same_other(account))),
                ),
            )
            .limit(1)
        )
    )


def hold(db: Session, group_id: uuid.UUID, account: riot.Account) -> User:
    friend = User(
        name=account.name,
        riot_name=account.name,
        riot_tag=account.tag,
        riot_puuid=account.puuid,
        held_by=group_id,
    )
    db.add(friend)
    db.flush()
    db.add(Membership(group_id=group_id, user_id=friend.id, role=Role.PLAYER))
    return friend


def claim(db: Session, user: User) -> None:
    """Gives somebody the places kept for their Riot IDs, only in groups they are already in."""
    mine = [(a.name, a.tag, a.puuid) for a in user.accounts]
    if user.riot_name:
        mine.append((user.riot_name, user.riot_tag, user.riot_puuid))
    for account in mine:
        claim_one(db, user, account)


def claim_one(db: Session, user: User, account: tuple[str, str, str | None]) -> None:
    mine = select(Membership.group_id).where(Membership.user_id == user.id)
    kept = select(User.id).where(User.held_by.in_(mine), same_account(*account))
    for friend_id in db.scalars(kept).all():
        already = aliased(Place)
        db.execute(
            update(Place)
            .where(
                Place.user_id == friend_id,
                ~select(already)
                .where(already.team_id == Place.team_id, already.user_id == user.id)
                .exists(),
            )
            .values(user_id=user.id)
            .execution_options(synchronize_session=False)
        )
        db.execute(delete(User).where(User.id == friend_id))


def add_starting_group() -> None:
    """On an empty database, makes the group named in .env, owned by the first admin."""
    settings = get_settings()
    if not settings.starting_group:
        return
    with Session(get_engine()) as db:
        if db.scalar(select(Group.id).limit(1)):
            return
        admin = settings.admin_discord_ids.split(",")[0].strip()
        if not admin:
            log.warning("STARTING_GROUP needs ADMIN_DISCORD_IDS, so the group has an owner")
            return
        accounts = {}
        for riot_id in filter(None, (x.strip() for x in settings.starting_riot_ids.split(","))):
            name, tag = riot.split(riot_id)
            accounts.setdefault((name.lower(), tag.lower()), riot.Account(None, name, tag))
        group = Group(name=settings.starting_group)
        owner = db.scalar(select(User).where(User.discord_id == admin))
        owner = owner or User(discord_id=admin, name="Owner")  # Discord's name follows at sign-in
        db.add_all([group, owner])
        db.flush()
        db.add(Membership(group_id=group.id, user_id=owner.id, role=Role.OWNER))
        for account in accounts.values():
            hold(db, group.id, account)
        db.commit()
