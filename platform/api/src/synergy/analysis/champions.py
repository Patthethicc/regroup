"""How champions do alone, against each other and together, counted from ranked games.

The answer has the shape of pre-game-guide's data/draft.json, which its draft model reads.
"""

import base64
from collections import Counter

import numpy as np

FEWEST, SHARE = 20, 0.01  # games in a role, and the part of a champion's own games, to count there


def spelled(champion: str) -> str:
    """Riot spells Fiddlesticks two ways. The page uses the one from its pictures."""
    return "Fiddlesticks" if champion == "FiddleSticks" else champion


def tables(games: list[tuple[str, bool, list]]) -> dict:
    """Each game is (patch, blue won, ten of [champion, physical, magic, true, ...] by slot)."""
    if not games:
        raise ValueError("no games")
    newest = max((g[0] for g in games), key=lambda p: [int(x) for x in p.split(".")])
    count: dict[tuple[str, int], np.ndarray] = {}
    for patch, blue_won, picks in games:
        for slot, (champion, *damage) in enumerate(p[:4] for p in picks):
            won, now = blue_won == (slot < 5), patch == newest
            row = count.setdefault((champion, slot % 5), np.zeros(7))
            row += (won and now, now, won, 1, *damage)
    whole: dict[str, float] = {}
    for (champion, _), row in count.items():
        whole[champion] = whole.get(champion, 0) + row[3]
    keep = sorted(
        k for k, row in count.items() if row[3] >= FEWEST and row[3] >= SHARE * whole[k[0]]
    )
    index = {k: i for i, k in enumerate(keep)}

    ids = np.array([[index.get((p[0], s % 5), -1) for s, p in enumerate(g[2])] for g in games])
    won = np.array([[g[1] == (s < 5) for s in range(10)] for g in games])
    n = len(keep)
    against, beside = np.zeros((2, n, n), int), np.zeros((2, n, n), int)
    for a in range(10):
        for b in range(10):
            both = (ids[:, a] >= 0) & (ids[:, b] >= 0)
            if a == b:
                continue
            into = beside if (a < 5) == (b < 5) else against
            np.add.at(into[0], (ids[both, a], ids[both, b]), 1)
            np.add.at(into[1], (ids[both, a], ids[both, b]), won[both, a])
    rows = []
    for champion, role in keep:
        wins, played, wins30, games30, *damage = count[champion, role]
        shown = [round(d / games30) for d in damage]
        rows.append([champion, role, int(wins), int(played), int(wins30), int(games30), shown])
    return {
        "format": 1,
        "source": "Ranked Flex, Gold to Emerald",
        "patch": newest,
        "version": f"{newest}.1",
        "date": "",
        "date30": "",
        "cutoff": f"Left out: a champion in a role with under {FEWEST} games.",
        "matches30": len(games),
        "rows": rows,
        "matchup": packed(*against),
        "synergy": packed(*beside),
    }


SMALL = {
    5001: "Health scaling",
    5005: "Attack speed",
    5007: "Ability haste",
    5008: "Adaptive force",
    5010: "Move speed",
    5011: "Health",
    5013: "Tenacity",
}
STEADY = 20  # games of the champion's usual that a lane opponent's games are mixed with
MORE = 8  # points above usual before a choice is worth naming
MAGIC, PHYSICAL = 0.5, 0.3  # magic part of a team's damage that counts as mostly one kind


def builds(games: list[tuple], items: dict[str, str], runes: dict[str, str]) -> dict:
    """What people took and ended the game with, by "champion|role". Only how often: whoever is
    winning finishes more items, so win rates would mislead.

    `into` is the main rune people take more than usual into a lane opponent, and `versus` the items
    they finish more than usual against mostly magic or mostly physical damage."""
    count: dict[str, dict] = {}
    for _, _, picks in games:
        magic = []
        for five in (picks[:5], picks[5:]):
            dealt = [sum(p[k] for p in five) for k in (1, 2, 3)]
            magic.append(dealt[1] / max(1, sum(dealt)))
        for slot, p in enumerate(picks):
            if len(p) < 6:
                continue
            row = count.setdefault(
                f"{p[0]}|{slot % 5}",
                {"n": 0, "runes": Counter(), "items": Counter(), "pages": Counter(), "into": {}}
                | {"versus": {"magic": [0, Counter()], "physical": [0, Counter()]}, "magic": 0},
            )
            row["n"] += 1
            row["magic"] += p[2] / max(1, p[1] + p[2] + p[3])
            bought = {items[str(i)] for i in p[5] if str(i) in items}
            row["items"].update(bought)
            theirs = magic[slot < 5]
            if theirs >= MAGIC or theirs <= PHYSICAL:
                kind = row["versus"]["magic" if theirs >= MAGIC else "physical"]
                kind[0] += 1
                kind[1].update(bought)
            if main := runes.get(str(p[4])):
                row["runes"][main] += 1
                row["into"].setdefault(picks[(slot + 5) % 10][0], Counter())[main] += 1
            if len(p) > 7 and len(p[7]) == 9:
                row["pages"][tuple(p[7])] += 1
    out = {}
    for key, row in count.items():
        if (n := row["n"]) < FEWEST:
            continue
        out[key] = {
            "games": n,
            "runes": row["runes"].most_common(2),
            "items": row["items"].most_common(6),
            "magic": round(100 * row["magic"] / n),
            "pages": [
                [[runes.get(str(r)) or SMALL.get(r, "Other") for r in full], k]
                for full, k in row["pages"].most_common(2)
            ],
            "paged": row["pages"].total(),
            "into": into(row["runes"], row["into"]),
            "versus": {
                kind: more(got, m, row["items"], n) for kind, (m, got) in row["versus"].items()
            },
        }
    return out


def into(usual: Counter, foes: dict[str, Counter]) -> dict[str, list]:
    """By lane opponent: [main rune, percent there, percent usually, games]."""
    found, total = {}, usual.total()
    for foe, took in foes.items():
        n = took.total()
        share = {r: (took[r] + STEADY * k / total) / (n + STEADY) for r, k in usual.items()}
        gain = {r: 100 * (share[r] - usual[r] / total) for r in took}
        best = max(gain, key=gain.__getitem__)
        if n >= FEWEST and gain[best] >= MORE:
            found[foe] = [best, round(100 * share[best]), round(100 * usual[best] / total), n]
    return found


def more(got: Counter, m: int, usual: Counter, n: int) -> list[list]:
    """Items finished more than usual: [item, percent there, percent usually]."""
    if m < 2 * FEWEST:
        return []
    rows = [[i, round(100 * k / m), round(100 * usual[i] / n)] for i, k in got.items()]
    rows = [r for r in rows if r[1] - r[2] >= MORE / 2]
    return sorted(rows, key=lambda r: r[2] - r[1])[:3]


MEASURES = ("cs", "gold", "vision", "part", "deaths", "farm")
ENOUGH_ROWS = 200  # players in a role before anybody is compared with them


def measured(seconds: int, seat: int, five: list[list[int]]) -> dict[str, float]:
    """One player's numbers. `five` is their team's [kills, deaths, assists, CS, gold, vision]."""
    minutes, me = seconds / 60, five[seat]
    kills, farm = sum(p[0] for p in five), sum(p[3] for p in five)
    return {
        "cs": me[3] / minutes,
        "gold": me[4] / minutes,
        "vision": me[5] / minutes,
        "part": (me[0] + me[2]) / kills if kills else 0,
        "deaths": me[1] * 10 / minutes,
        "farm": me[3] / farm if farm else 0,
    }


def usual(games: list[tuple[int, list]]) -> dict:
    """For each role and measure, the number that 0, 5, 10 ... 100 percent of players are under."""
    seen: dict[int, dict[str, list[float]]] = {}
    for seconds, picks in games:
        if len(picks[0]) < 7:
            continue
        for slot in range(10):
            team = [p[6] for p in picks[slot // 5 * 5 : slot // 5 * 5 + 5]]
            into = seen.setdefault(slot % 5, {m: [] for m in MEASURES})
            for name, value in measured(seconds, slot % 5, team).items():
                into[name].append(value)
    return {
        str(seat): {
            "players": len(rows["cs"]),
            **{m: np.percentile(v, range(0, 101, 5)).round(4).tolist() for m, v in rows.items()},
        }
        for seat, rows in seen.items()
        if len(rows["cs"]) >= ENOUGH_ROWS
    }


def banned(games: list[list[int]], names: dict[int, str]) -> list[tuple[str, float]]:
    """How often champions are banned, in percent of games."""
    count = Counter(names[c] for bans in games for c in set(bans) if c in names)
    return [(c, round(100 * n / len(games), 1)) for c, n in count.most_common(20)]


def packed(games: np.ndarray, wins: np.ndarray) -> str:
    """Every pair a < b as variable-length numbers: games, then a's wins if there were any.
    The reader expects both champions' records added together, so everything counts twice."""
    out = bytearray()

    def put(v: int) -> None:
        while v > 127:
            out.append(v % 128 + 128)
            v //= 128
        out.append(v)

    n = len(games)
    for a in range(n):
        for g, w in zip(games[a, a + 1 :].tolist(), wins[a, a + 1 :].tolist(), strict=True):
            put(2 * g)
            if g:
                put(2 * w)
    return base64.b64encode(bytes(out)).decode()
