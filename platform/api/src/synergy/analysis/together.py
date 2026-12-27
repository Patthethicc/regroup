"""How pairs, threes and fives of a group do together, and who plays where.

Counts and averages only. None of it is part of the draft's win chance.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from itertools import combinations

import numpy as np

from synergy.analysis.review import champion
from synergy.analysis.timeline import near

NEED = {2: 8, 3: 12}  # games together before a pair or a trio is judged
OTHERS = 5  # games by other people in the same two roles before there is something to compare with
CLOSE = 3000  # units on the map, about a screen
CLEAR = 2.6  # standard errors. High, because a group has dozens of pairs and some look good by luck


def seen(g: dict, a: int, b: int) -> np.ndarray:
    """Kills by either, kills the other was in on, minutes with both on the map, minutes close,
    games that reached 15 and the pair's gold lead then. `a` and `b` are roles, 0 to 4."""
    us, them = (0, 5) if g["info"]["blue"] else (5, 0)
    x, y, frames = us + a + 1, us + b + 1, g["frames"]
    kills = [k for k in g["kills"] if k[1] in (x, y)]
    both = sum((y if k[1] == x else x) in k[3] for k in kills)
    spots = [(f[x - 1], f[y - 1]) for f in frames[2:]]
    spots = [(p, q) for p, q in spots if p[0] is not None and q[0] is not None]
    close = sum(near(p, q[:2], CLOSE) for p, q in spots)
    late = len(frames) > 15
    gold = sum(frames[15][us + r][2] - frames[15][them + r][2] for r in (a, b)) if late else 0
    return np.array([len(kills), both, len(spots), close, late, gold], float)


def shown(total: np.ndarray) -> dict:
    kills, both, minutes, close, late, gold = total.tolist()
    return {
        "kills": round(100 * both / kills) if kills else None,
        "close": round(100 * close / minutes) if minutes else None,
        "gold": round(gold / late) if late else None,
    }


def verdict(n: int, won: int, games: int, wins: int) -> str | None:
    """Against the group's games without them. None when that can't be told apart from luck."""
    rest, rest_won = games - n, wins - won
    if rest < OTHERS:
        return None
    p, q = won / n, rest_won / rest
    pooled = wins / games
    error = math.sqrt(pooled * (1 - pooled) * (1 / n + 1 / rest))
    if not error or abs(p - q) < CLEAR * error:
        return None
    return "better" if p > q else "worse"


def together(sides: list[dict]) -> dict:
    """`sides` holds what review.side() made of each game."""
    wins = sum(bool(g["info"]["win"]) for g in sides)
    seats: dict[tuple, list] = defaultdict(lambda: [0, 0])
    champs: dict[tuple, Counter] = defaultdict(Counter)
    champ_wins: Counter = Counter()
    groups: dict[int, dict] = {n: defaultdict(lambda: [0, 0]) for n in (2, 3, 5)}
    pairs: dict[tuple, np.ndarray] = defaultdict(lambda: np.zeros(6))
    roles: dict[tuple, np.ndarray] = defaultdict(lambda: np.zeros(6))
    count: Counter = Counter()
    pair_wins: Counter = Counter()
    for g in sides:
        info, us, won = g["info"], 0 if g["info"]["blue"] else 5, bool(g["info"]["win"])
        who = [n if known else None for n, known in zip(info["names"], info["roster"], strict=True)]
        for r, name in enumerate(who):
            if name:
                key = (name, r)
                seats[key][0] += 1
                seats[key][1] += won
                champs[key][info["champs"][us + r]] += 1
                champ_wins[(*key, info["champs"][us + r])] += won
        for a, b in combinations(range(5), 2):
            found = seen(g, a, b)
            roles[a, b] += found
            count[a, b] += 1
            if who[a] and who[b]:
                pairs[who[a], a, who[b], b] += found
                count[who[a], a, who[b], b] += 1
                pair_wins[who[a], a, who[b], b] += won
        for size, into in groups.items():
            for some in combinations(sorted(n for n in who if n), size):
                into[some][0] += 1
                into[some][1] += won

    def many(size: int) -> list[dict]:
        need = NEED[size]
        rows = [
            {
                "people": list(who),
                "games": n,
                "wins": won,
                "verdict": verdict(n, won, len(sides), wins) if n >= need else None,
            }
            for who, (n, won) in groups[size].items()
        ]
        return sorted(rows, key=lambda r: (-r["games"], r["people"]))

    detail = []
    for key, total in pairs.items():
        x, a, y, b = key
        others = count[a, b] - count[key]
        detail.append(
            {
                "people": [x, y],
                "seats": [a, b],
                "games": count[key],
                "wins": pair_wins[key],
                **shown(total),
                "others": shown(roles[a, b] - total) if others >= OTHERS else None,
            }
        )
    return {
        "games": len(sides),
        "wins": wins,
        "needed": NEED[2],
        "needed_trio": NEED[3],
        "seats": [
            {
                "person": name,
                "seat": r,
                "games": n,
                "wins": won,
                "champions": [
                    {
                        "champion": c,
                        "champion_name": champion(c),
                        "games": m,
                        "wins": champ_wins[name, r, c],
                    }
                    for c, m in champs[name, r].most_common()
                ],
            }
            for (name, r), (n, won) in sorted(seats.items(), key=lambda s: -s[1][0])
        ],
        "pairs": many(2),
        "trios": many(3),
        "fives": [
            {"people": list(who), "games": n, "wins": won} for who, (n, won) in groups[5].items()
        ],
        "roles": sorted(detail, key=lambda r: (-r["games"], r["people"])),
    }
