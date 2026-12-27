"""How champions do in China, from Tencent's own champion page (101.qq.com).

Riot's API doesn't cover China. The page is public and shows the super server (峡谷之巅, Solo Queue
of the best players) as a rank of its own. Two questions, a few times a day. These numbers are only
shown: the page gives no number of games, so they can't be weighed into the win chance.
"""

import json
import logging
from datetime import date, datetime, timedelta

import httpx
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import facts
from synergy.analysis.champions import spelled
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.models import ChinaTables, now

log = logging.getLogger(__name__)
SITE = "https://mlol.qt.qq.com"
FRESH, AGAIN = timedelta(hours=6), timedelta(hours=1)  # the page itself changes once a day
SUPER, EVERYONE = 88, 255  # the page's numbers for the super server and for all ranks
ROLES = {"TOP": "top", "JUNGLE": "jungle", "MIDDLE": "mid", "BOTTOM": "adc", "SUPPORT": "support"}
FEWEST = 100  # champions in a full answer. The page lists about 200, one for each role
transport: httpx.BaseTransport | None = None  # tests put a pretend site here


def ask(site: httpx.Client, rank: int, patch: str) -> tuple[date, list[list[str]]] | None:
    """The day the numbers are from, and a row for each champion and role. None: nothing yet."""
    query = {"itier": rank, "version_id": patch, "lane": "ALL", "sort_metric": 1, "sort_order": 2}
    path = "/go/battle_info/odp_proxy/lol_101strategy"
    answer = site.get(path, params=query).raise_for_status().json()
    text = next((v for v in answer["data"]["_fieldValues"].values() if v), "")
    if not text:
        return None
    found = json.loads(text)
    rows = [r.split("_") for r in found["datadetails"].split("#") if r]
    if len(rows) < FEWEST:
        return None
    return datetime.strptime(found["dtstatdate"], "%Y%m%d").date(), rows


def share(text: str) -> float:
    number = float(text)
    if not 0 <= number <= 100:
        raise ValueError("not a percentage")
    return number


def opponents(text: str, names: dict[int, str]) -> list[list]:
    """[champion, how often we win against it]. Each is place$champion$win rate$score."""
    found = [part.split("$") for part in text.split("|") if part]
    return [[names[int(f[1])], share(f[2])] for f in found if int(f[1]) in names]


def shrink(best: list[list[str]], everyone: list[list[str]], names: dict[int, str]) -> dict:
    """Counters come from all ranks: on the super server they rest on a handful of games."""
    rows = [
        {
            "champion": names[int(r[1])],
            "role": ROLES[r[3]],
            "win": share(r[4]),
            "picked": share(r[5]),
            "banned": share(r[6]),
        }
        for r in best
        if int(r[1]) in names and r[3] in ROLES
    ]
    lanes = {
        f"{names[int(r[1])]}|{ROLES[r[3]]}": {
            "good": opponents(r[11], names),
            "bad": opponents(r[12], names),
        }
        for r in everyone
        if int(r[1]) in names and r[3] in ROLES
    }
    return {"rows": rows, "lanes": lanes}


def refresh() -> None:
    if not get_settings().china_data:
        return
    with Session(get_engine()) as db:
        have, known = db.get(ChinaTables, 1), facts.current(db)
        if not known or (have and have.checked_at > now() - FRESH):
            return
        patch = facts.patch(db)
        db.commit()
    names = {c["key"]: spelled(name) for name, c in known["champions"].items()}
    made = None
    try:
        with httpx.Client(transport=transport, timeout=30, base_url=SITE) as site:
            best = ask(site, SUPER, patch)
            everyone = best and ask(site, EVERYONE, patch)
        if best and everyone:
            data = shrink(best[1], everyone[1], names)
            made = {"day": best[0], "patch": patch, "data": data, "checked_at": now()}
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError, AttributeError) as error:
        log.warning("No new numbers from China: %s", type(error).__name__)
    with Session(get_engine()) as db:
        if made:
            db.execute(
                insert(ChinaTables)
                .values(id=1, **made)
                .on_conflict_do_update(index_elements=[ChinaTables.id], set_=made)
            )
        elif have := db.get(ChinaTables, 1):  # what we have stays, and it tries again soon
            have.checked_at = now() - FRESH + AGAIN
        db.commit()


def current(db: Session) -> ChinaTables | None:
    return db.get(ChinaTables, 1) if get_settings().china_data else None
