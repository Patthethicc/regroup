"""Posts one recap to Discord after each session, through a webhook the group's owner made."""

import logging
import re
import uuid
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from synergy.analysis.patterns import HOURS
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.games import confirmed
from synergy.models import Group, GroupMatch, Match, Recap, now
from synergy.reviews import trends_of

log = logging.getLogger(__name__)
transport: httpx.BaseTransport | None = None  # tests put a pretend Discord here
# Only Discord's own address, so the server can't be made to call anything else.
ADDRESS = re.compile(r"https://(?:ptb\.|canary\.)?discord(?:app)?\.com/api/webhooks/(\d+)/([\w-]+)")


class Refused(Exception):
    pass


def tidy(url: str) -> str | None:
    found = ADDRESS.fullmatch(url.strip())
    return found and f"https://discord.com/api/webhooks/{found[1]}/{found[2]}"


def talk(method: str, url: str, **body) -> httpx.Response:
    with httpx.Client(transport=transport, timeout=15) as discord:
        answer = discord.request(method, url, **body)
    if answer.status_code in (401, 403, 404):
        raise Refused
    return answer.raise_for_status()


def channel(url: str) -> str:
    """Asks Discord whether the webhook exists. Posts nothing."""
    return str(talk("GET", url).json().get("name") or "Webhook")[:100]


def safe(text: str) -> str:
    """A name can't format the message, make a link or call people."""
    return re.sub(r"([\\*_~`|>#\[\]()<@:-])", r"\\\1", text)


def write(group: str, s: dict) -> str:
    n, won, home = len(s["games"]), s["wins"], get_settings().base_url
    lines = [
        f"**{safe(group)}: {won} won, {n - won} lost** on <t:{int(s['when'] / 1000)}:D>",
        *(f"- {safe(h['label'])}: a problem in {h['count']} games" for h in s["habits"]),
        *(
            f"- {safe(p['member'])}: {safe(p['title'][:1].lower() + p['title'][1:])}, "
            f"in {p['count']} games"
            for p in s["players"]
        ),
        *(
            f"- Better than usual. {safe(b['label'])}: {safe(str(b['now']))}, "
            f"usually {safe(str(b['usual']))}"
            for b in s["better"]
        ),
        *(
            f"Watch {safe(w['at'])}: {safe(w['title'])} ({w['before']}% to {w['after']}%) "
            f"<{home}/#{w['id']}>"
            for w in s["watch"][:3]
        ),
    ]
    text = ""
    for line in lines:  # Discord refuses more than 2,000 characters
        if len(text) + len(line) < 1900:
            text += line + "\n"
    return text


def newest_end(db: Session, group_id: uuid.UUID) -> tuple[datetime, datetime] | None:
    """When the group's newest game started and ended."""
    found = db.execute(
        select(Match.played_at, Match.seconds)
        .join(GroupMatch)
        .where(GroupMatch.group_id == group_id, GroupMatch.blue.is_not(None))
        .where(Match.state == "ready")
        .order_by(Match.played_at.desc())
        .limit(1)
    ).first()
    return found and (found[0], found[0] + timedelta(seconds=found[1]))


def send_all() -> None:
    with Session(get_engine()) as db:
        groups = db.scalars(select(Recap.group_id).where(Recap.problem.is_(None))).all()
    for group_id in groups:
        send(group_id)


def send(group_id: uuid.UUID) -> None:
    with Session(get_engine()) as db:
        recap = db.scalar(select(Recap).where(Recap.group_id == group_id).with_for_update())
        newest = newest_end(db, group_id)
        # A session is over once nobody has played for as long as sessions are apart.
        if not recap or not newest or newest[0] <= recap.done_until:
            return
        waiting = select(func.count()).select_from(GroupMatch).join(Match)
        waiting = waiting.where(GroupMatch.group_id == group_id, Match.state == "waiting")
        if newest[1] > now() - timedelta(hours=HOURS) or db.scalar(waiting):
            return
        group = db.get_one(Group, group_id)
        found = trends_of(db, group_id) if confirmed(db, group_id) else {}
        # Only the newest. After a long break nobody wants ten messages at once.
        last = next(iter(found.get("sessions", [])), None)
        new = last and datetime.fromtimestamp(last["when"] / 1000, UTC) > recap.done_until
        # Written down before sending: a lost answer may cost a recap, but never sends two.
        url, recap.done_until = recap.url, newest[0]
        text = write(group.name, last) if new else None
        db.commit()
        if not text:
            return
        try:
            talk("POST", url, json={"content": text, "allowed_mentions": {"parse": []}})
        except Refused:
            again = db.scalar(select(Recap).where(Recap.group_id == group_id, Recap.url == url))
            if again:
                again.problem = "refused"
                db.commit()
        except httpx.HTTPError as error:
            # Never the error itself: its text holds the webhook's address.
            log.warning("A recap wasn't sent: %s", type(error).__name__)
