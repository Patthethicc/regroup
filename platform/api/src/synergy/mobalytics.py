"""The most popular build of a champion on Mobalytics, for the chat.

Uses the service behind Mobalytics' own widgets for other websites. It wants a key, which
Mobalytics gives out on its Discord. Without the owner's own key this is off: the key inside the
public widget belongs to the widget. Allowed for private, personal use only, so remove the key
before opening the site to everyone.

Check the key with: uv run python -m synergy.mobalytics
"""

import logging
import time
from dataclasses import dataclass, field

import httpx

from synergy.config import get_settings

log = logging.getLogger(__name__)
SERVICE = "https://extwidget.mobalytics.gg/lol-gql"
PAGE = "https://mobalytics.gg/lol/champions/{}/build"
ROLES = ("TOP", "JUNGLE", "MID", "ADC", "SUPPORT")
KEPT = 24 * 60 * 60  # seconds. Builds hardly change within a day
PAUSE = 10 * 60  # seconds without asking after a no
FEWEST = 100  # games behind a build
QUERY = """query Build($champion: String!, $role: Rolename, $gameMode: GameMode!) {
  lol { champion(filters: { slug: $champion, role: $role, gameMode: $gameMode }) {
    build(filters: {}) {
      role patch skillMaxOrder items { type items } perks { IDs } stats { wins matchCount }
    }
  } }
}"""
SLUGS = {"MonkeyKing": "wukong"}  # everybody else is spelled as in Riot's files
transport: httpx.BaseTransport | None = None  # tests put a pretend site here


@dataclass
class Memory:
    paused: float = 0
    found: dict[tuple[str, int], tuple[float, dict | None]] = field(default_factory=dict)


memory = Memory()


def ready() -> bool:
    return bool(get_settings().mobalytics_key.get_secret_value())


def slug(champion: str) -> str:
    return SLUGS.get(champion, champion.lower())


def read(champion: str, role: int) -> dict | None:
    values = {"champion": slug(champion), "role": ROLES[role], "gameMode": "SUMMONER_RIFT"}
    headers = {
        "Authorization": f"Bearer {get_settings().mobalytics_key.get_secret_value()}",
        "User-Agent": "regroup/1.0 (private, non-commercial)",
    }
    with httpx.Client(transport=transport, timeout=4, headers=headers) as site:
        answer = site.post(SERVICE, json={"query": QUERY, "variables": values})
    if not answer.is_success:
        memory.paused = time.monotonic() + PAUSE
    found = answer.raise_for_status().json()["data"]["lol"]["champion"]
    build = found and found["build"]
    if not build or build["role"] != ROLES[role]:
        return None
    games, wins = int(build["stats"]["matchCount"]), int(build["stats"]["wins"])
    if games < FEWEST or not 0 <= wins <= games:
        return None
    return {
        "patch": str(build["patch"])[:10],
        "games": games,
        "wins": wins,
        "runes": [str(int(i)) for i in build["perks"]["IDs"]],
        "items": {i["type"]: [str(int(x)) for x in i["items"]] for i in build["items"]},
        "skills": ["QWER"[int(i) - 1] for i in build["skillMaxOrder"]],
    }


def build(champion: str, role: int) -> dict | None:
    """None when it's off, refused, slow or unknown: the chat goes on without it."""
    now, key = time.monotonic(), (champion, role)
    if not ready() or now < memory.paused:
        return None
    if (kept := memory.found.get(key)) and kept[0] > now:
        return kept[1]
    try:
        made = read(champion, role)
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError, AttributeError) as error:
        log.warning("Nothing from Mobalytics: %s", type(error).__name__)
        return None
    memory.found[key] = (now + KEPT, made)
    return made


def told(name: str, seat: str, made: dict, facts: dict) -> str:
    """In words, with the names Riot uses."""

    def named(ids: list[str], kind: str) -> str:
        return ", ".join(facts[kind][i] for i in ids if i in facts[kind])

    parts = [
        f"Mobalytics' most popular build for {name} {seat}, patch {made['patch']}, "
        f"{made['games']:,} games, {100 * made['wins'] / made['games']:.1f}% won. Popular isn't "
        "proof of best. Say it's from Mobalytics when you use it."
    ]
    for title, said in (
        ("Runes, keystone first", named(made["runes"], "runes")),
        ("Core items", named(made["items"].get("Core", []), "items")),
        ("Then", named(made["items"].get("FullBuild", []), "items")),
        ("Depending on the game", named(made["items"].get("Situational", []), "items")),
        ("Level up first to last", " > ".join(made["skills"])),
    ):
        if said:
            parts.append(f"{title}: {said}.")
    return " ".join(parts)


def main() -> None:
    if not ready():
        raise SystemExit("Set MOBALYTICS_KEY in .env. Mobalytics gives keys out on its Discord.")
    try:
        made = read("Ahri", 2)
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as error:
        raise SystemExit(f"It doesn't work yet: {type(error).__name__}: {error}") from None
    if not made:
        raise SystemExit("It answered, but without a build for Ahri.")
    print(f"Mobalytics works. Ahri mid on patch {made['patch']}, from {made['games']:,} games.")


if __name__ == "__main__":
    main()
