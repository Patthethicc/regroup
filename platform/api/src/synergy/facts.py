"""What Riot publishes about champions, items and runes (Data Dragon), kept for the newest patch."""

import logging
import re
from datetime import timedelta
from html import unescape

import httpx
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy.db import get_engine
from synergy.games import pack, unpack
from synergy.models import GameFacts, now

log = logging.getLogger(__name__)
SITE = "https://ddragon.leagueoflegends.com"
FRESH = timedelta(hours=12)
SHAPE = 4  # one more whenever shrink keeps something new, so the same patch is read again
FINISHED = 2000  # gold. Cheaper items without an upgrade are starting items and such
transport: httpx.BaseTransport | None = None  # tests put a pretend site here


def plain(text: str) -> str:
    return " ".join(unescape(re.sub(r"<[^>]+>", " ", text)).split())


# What an item is bought against, found by the words in its description.
KINDS = {
    "healing": r"Wounds",
    "armor": r"\d+</attention> Armor<|\d+</attention> Armor$",
    "magic": r"\d+</attention> Magic Resist<",
    "tanks": r"Armor Penetration|Magic Penetration|Lethality|max(imum)? Health (physical|magic)",
}


def bought_for(items: dict) -> dict[str, list[str]]:
    """Items on Summoner's Rift for each problem. Cheap parts only count against healing."""
    shop = [
        i
        for i in items["data"].values()
        if i["maps"].get("11") and i["gold"].get("purchasable", True) and i.get("description")
    ]
    full = [i for i in shop if not i.get("into") and i["gold"]["total"] >= FINISHED]
    return {
        kind: sorted(
            {i["name"] for i in (shop if kind == "healing" else full)}
            & {i["name"] for i in shop if re.search(words, i["description"])}
        )
        for kind, words in KINDS.items()
    }


def pictures(champions: dict, items: dict, runes: list) -> dict[str, str]:
    """Where Data Dragon keeps the picture of everything the chat can name, after its version."""
    found = {}
    for key, i in items["data"].items():  # some names come twice: the first is the one in the shop
        if i["maps"].get("11") and i["gold"].get("purchasable", True):
            found.setdefault(i["name"], f"img/item/{key}.png")
    for tree in runes:
        for r in [tree, *(r for slot in tree["slots"] for r in slot["runes"])]:
            if r.get("icon"):
                found[r["name"]] = f"img/{r['icon']}"
    for c in champions["data"].values():
        found[c["name"]] = f"img/champion/{c['id']}.png"
    return found


def pictured(text: str, facts: dict) -> dict[str, str]:
    """The names in a text that have a picture, and its address."""
    text, out = text.replace("’", "'"), {}
    for name, path in facts.get("pictures", {}).items():
        if name in text and re.search(rf"(?<!\w){re.escape(name)}(?!\w)", text):
            out[name] = address(path, facts["version"])
    return out


def address(path: str, version: str) -> str:
    """Rune pictures are the only ones that don't belong to a patch."""
    at = "" if path.startswith("img/perk-images") else f"{version}/"
    return f"{SITE}/cdn/{at}{path}"


def shop(facts: dict) -> dict[str, dict]:
    """The picture and price of every finished item, by name."""
    drawn, prices = facts.get("pictures", {}), facts.get("prices", {})
    return {
        name: {"picture": address(drawn[name], facts["version"]), "gold": gold}
        for name, gold in prices.items()
        if name in drawn
    }


def trees(facts: dict) -> list[dict]:
    """The rune trees as the game shows them: each row's choices with their pictures."""

    def one(name: str) -> dict:
        path = facts["pictures"].get(name)
        return {"name": name, "picture": path and address(path, facts["version"])}

    return [
        {**one(t["name"]), "rows": [[one(r) for r in row] for row in t["rows"]]}
        for t in facts.get("trees", [])
    ]


def shrink(champions: dict, items: dict, runes: list) -> dict:
    return {
        "shape": SHAPE,
        "kinds": bought_for(items),
        "pictures": pictures(champions, items, runes),
        "about": {  # what items and runes do, in Riot's words
            **{
                i["name"]: plain(i.get("description", ""))
                for i in items["data"].values()
                if i["maps"].get("11") and not i.get("into") and i["gold"]["total"] >= FINISHED
            },
            **{
                r["name"]: plain(r.get("shortDesc", ""))
                for tree in runes
                for slot in tree["slots"]
                for r in slot["runes"]
            },
        },
        "champions": {
            c["id"]: {
                "key": int(c["key"]),
                "name": c["name"],
                "tags": c["tags"],
                "tips": [plain(t) for t in c["enemytips"]],
                "own_tips": [plain(t) for t in c.get("allytips", [])],
                "range": round(c.get("stats", {}).get("attackrange", 0)),
                "spells": [
                    {"key": "Passive", "name": c["passive"]["name"], "cooldown": None}
                    | {"text": plain(c["passive"]["description"])}
                ]
                + [
                    {"key": key, "name": s["name"], "cooldown": s["cooldownBurn"]}
                    | {"text": plain(s["description"])}
                    for key, s in zip("QWER", c["spells"], strict=True)
                ],
            }
            for c in champions["data"].values()
        },
        # Finished items only: nothing builds out of them.
        "items": {
            key: i["name"]
            for key, i in items["data"].items()
            if not i.get("into") and i["gold"]["total"] >= FINISHED and i["maps"].get("11")
        },
        "prices": {
            i["name"]: i["gold"]["total"]
            for i in items["data"].values()
            if not i.get("into") and i["gold"]["total"] >= FINISHED and i["maps"].get("11")
        },
        "trees": [
            {"name": t["name"], "rows": [[r["name"] for r in slot["runes"]] for slot in t["slots"]]}
            for t in runes
        ],
        "runes": {
            str(r["id"]): r["name"]
            for tree in runes
            for r in [tree, *(r for slot in tree["slots"] for r in slot["runes"])]
        },
    }


def refresh() -> None:
    """Looks for a new patch twice a day."""
    with Session(get_engine()) as db:
        have = db.get(GameFacts, 1)
        same = have and unpack(have.data).get("shape") == SHAPE
        if same and have.checked_at > now() - FRESH:
            return
        old = have.version if same else None
        db.commit()
        try:
            with httpx.Client(transport=transport, timeout=60, base_url=SITE) as site:

                def get(path: str):
                    return site.get(path).raise_for_status().json()

                newest = get("/api/versions.json")[0]
                made = {"version": newest, "checked_at": now()}
                if newest != old:
                    at = f"/cdn/{newest}/data/en_US"
                    files = ("championFull", "item", "runesReforged")
                    made["data"] = pack(shrink(*(get(f"{at}/{f}.json") for f in files)))
        except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as error:
            log.warning("No new game facts: %s", type(error).__name__)
            return
        if have:
            for name, value in made.items():
                setattr(have, name, value)
        else:
            db.execute(insert(GameFacts).values(id=1, **made).on_conflict_do_nothing())
        db.commit()


def patch(db: Session) -> str:
    """The newest patch, for champion pictures."""
    version = db.scalar(select(GameFacts.version).where(GameFacts.id == 1)) or "16.24.1"
    return ".".join(version.split(".")[:2])


def current(db: Session) -> dict | None:
    row = db.get(GameFacts, 1)
    return {**unpack(row.data), "version": row.version} if row else None
