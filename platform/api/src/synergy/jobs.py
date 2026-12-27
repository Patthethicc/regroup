"""Background jobs. The queue lives in PostgreSQL, so no extra service is needed.

Run the worker with: uv run python -m synergy.worker
"""

import asyncio
import sys
import uuid

from procrastinate import App, PsycopgConnector, SyncPsycopgConnector
from procrastinate.exceptions import AlreadyEnqueued, UniqueViolation
from procrastinate.jobs import Status
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from synergy import accounts, china, collect, facts, games, pros, recaps, riot, scouting, solo
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.models import Group, Invite, RiotAccount, ScoutReport, Share, User, UserSession, now

queue = App(connector=PsycopgConnector(conninfo=get_settings().psycopg_url))


@queue.periodic(cron="0 * * * *")
@queue.task(queueing_lock="remove_expired")
def remove_expired(timestamp: int) -> None:
    """Every hour: forget old sign-ins, invites, share links and scouting reports."""
    with Session(get_engine()) as db:
        for table in (UserSession, Invite, Share, ScoutReport):
            db.execute(delete(table).where(table.expires_at <= now()))
        accounts.remove_unused_games(db)
        db.commit()


@queue.periodic(cron="*/10 * * * *")
@queue.task(queueing_lock="check_riot_ids")
def check_riot_ids(timestamp: int) -> None:
    """Every ten minutes: ask Riot about the Riot IDs it couldn't confirm when they were saved."""
    with Session(get_engine()) as db:
        waiting = select(User).where(User.riot_name.is_not(None), User.riot_puuid.is_(None))
        for user in db.scalars(waiting.order_by(func.random()).limit(20)).all():
            try:
                account = riot.find_account(user.riot_name, user.riot_tag, patience=60)
            except riot.Unanswered:
                return
            if account:
                # Only if they haven't typed another one in the meantime.
                db.execute(
                    update(User)
                    .where(
                        User.id == user.id,
                        User.riot_name == user.riot_name,
                        User.riot_tag == user.riot_tag,
                    )
                    .values(riot_puuid=account.puuid)
                )
                db.commit()
        more = select(RiotAccount).where(RiotAccount.puuid.is_(None)).order_by(func.random())
        for other in db.scalars(more.limit(20)).all():
            try:
                account = riot.find_account(other.name, other.tag, patience=60)
            except riot.Unanswered:
                return
            if account:
                db.execute(
                    update(RiotAccount)
                    .where(RiotAccount.id == other.id)
                    .values(puuid=account.puuid)
                )
                db.commit()


@queue.periodic(cron="*/30 * * * *")
@queue.task(queueing_lock="check_groups")
def check_groups(timestamp: int) -> None:
    """Every half hour: look for new games in every group."""
    with Session(get_engine()) as db:
        ids = db.scalars(select(Group.id)).all()
    for group_id in ids:
        games.check_group(group_id)
    ask_for_import()


@queue.task(name="check_group")
def check_group(group_id: str) -> None:
    games.check_group(uuid.UUID(group_id))
    ask_for_import()


@queue.periodic(cron="*/5 * * * *")
@queue.task(name="import_waiting", lock="import_waiting", queueing_lock="import_waiting")
def import_waiting(timestamp: int = 0) -> None:
    """Fetches found games. The five-minute repeat picks up again after Riot was down."""
    games.refresh_facts()
    games.import_waiting()


@queue.periodic(cron="*/5 * * * *")
@queue.task(name="collect_drafts", lock="collect_drafts", queueing_lock="collect_drafts")
def collect_drafts(timestamp: int = 0) -> None:
    """Reads ranked games for the draft page, whenever nothing else is asking Riot."""
    collect.collect()


@queue.periodic(cron="15 * * * *")
@queue.task(name="collect_solo", lock="collect_solo", queueing_lock="collect_solo")
def collect_solo(timestamp: int = 0) -> None:
    """Every hour: read new Solo Queue games of the people in groups."""
    solo.collect()


@queue.periodic(cron="*/10 * * * *")
@queue.task(name="send_recaps", lock="send_recaps", queueing_lock="send_recaps")
def send_recaps(timestamp: int = 0) -> None:
    recaps.send_all()


@queue.periodic(cron="*/5 * * * *")
@queue.task(name="refresh_game_facts", lock="game_facts", queueing_lock="game_facts")
def refresh_game_facts(timestamp: int = 0) -> None:
    facts.refresh()


@queue.periodic(cron="7 * * * *")
@queue.task(name="refresh_pros", lock="refresh_pros", queueing_lock="refresh_pros")
def refresh_pros(timestamp: int = 0) -> None:
    pros.refresh()


@queue.periodic(cron="22 * * * *")
@queue.task(name="refresh_china", lock="refresh_china", queueing_lock="refresh_china")
def refresh_china(timestamp: int = 0) -> None:
    china.refresh()


@queue.task(name="scout", lock="scout")
def scout(report_id: str) -> None:
    scouting.run(uuid.UUID(report_id))


@queue.periodic(cron="* * * * *")
@queue.task(name="rescue", queueing_lock="rescue")
async def rescue(timestamp: int = 0) -> None:
    """Jobs whose worker was cut off start again. They'd stay marked as running for good, and
    their lock would hold back every later one. All jobs here can safely run twice."""
    for job in await queue.job_manager.get_stalled_jobs(seconds_since_heartbeat=60):
        try:
            await queue.job_manager.retry_job(job)
        except UniqueViolation:  # the next one is already waiting
            await queue.job_manager.finish_job_by_id_async(job.id, Status.FAILED, delete_job=False)


def ask(name: str, lock: str, **values) -> None:
    """Queues a job from ordinary code, unless the same one is already waiting."""
    # An app of its own: this one is opened and closed for each request.
    app = App(connector=SyncPsycopgConnector(conninfo=get_settings().psycopg_url))
    with app.open():
        try:
            app.configure_task(name, queueing_lock=lock).defer(**values)
        except AlreadyEnqueued:
            pass


def ask_for_import() -> None:
    ask("import_waiting", "import_waiting")


async def work(**options) -> None:
    async with queue.open_async():
        await queue.run_worker_async(**options)


def run(concurrency: int = 4, **options) -> None:
    # psycopg can't use the default Windows event loop.
    loop = asyncio.SelectorEventLoop if sys.platform == "win32" else None
    with asyncio.Runner(loop_factory=loop) as runner:
        runner.run(work(concurrency=concurrency, **options))
