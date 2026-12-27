"""Which pro plays most like each of us, and who to look up for each champion.

From flex-review (MIT), with the numbers that Leaguepedia has. A number is compared with everyone
else in the same role at the same level first, so a match is about style, not skill.
"""

from collections import Counter

import numpy as np

from synergy.analysis.champions import spelled
from synergy.analysis.players import numbers

STYLE = {
    "cs": ("farm more", "farm less"),
    "deaths": ("die more", "die less"),
    "share": ("join more kills", "join fewer kills"),
    "vision": ("ward more", "ward less"),
}
# Our games in the role; a pro's games; a pro's games on the champion; champions listed; our games
# on one of them.
NEED, GAMES, PLAYED, CHAMPIONS, OURS = 10, 20, 3, 5, 2
SUPPORT = 4


def parts(seat: int) -> list[str]:
    return [k for k in STYLE if seat != SUPPORT or k != "cs"]  # they aren't there to farm


def leaning(rows: list[tuple[str | None, dict]], seat: int) -> dict[str, tuple[int, dict]]:
    """Name -> games and how far each number is from everyone's in `rows`, in standard deviations.
    Rows without a name only count towards everyone."""
    level = {}
    for k in parts(seat):
        seen = [a[k] for _, a in rows if a.get(k) is not None]
        if len(seen) > 1:
            level[k] = (np.mean(seen), max(np.std(seen), 1e-6))
    mine: dict[str, list[dict]] = {}
    for name, a in rows:
        if name:
            mine.setdefault(name, []).append(a)
    return {
        name: (
            len(all_),
            {
                k: float((np.mean(v) - m) / s)
                for k, (m, s) in level.items()
                if (v := [a[k] for a in all_ if a.get(k) is not None])
            },
        )
        for name, all_ in mine.items()
    }


def apart(a: dict, b: dict, seat: int) -> float:
    both = [k for k in parts(seat) if k in a and k in b]
    return float(np.sqrt(np.mean([(a[k] - b[k]) ** 2 for k in both]))) if both else float("inf")


def alike(a: dict, b: dict, seat: int) -> list[str]:
    """Up to two numbers where both lean the same way the most."""
    lean = [k for k in parts(seat) if k in a and k in b and a[k] * b[k] > 0]
    lean.sort(key=lambda k: -min(abs(a[k]), abs(b[k])))
    return [STYLE[k][0 if a[k] > 0 else 1] for k in lean[:2]]


def twin(seat: int, style: tuple[int, dict], champions: list[str], pros: list[dict]) -> dict:
    """`champions` are the ones our player had at least twice in this role, most played first."""
    close = [p for p in pros if p["seat"] == seat and p["games"] >= GAMES]
    close.sort(key=lambda p: apart(style[1], p["style"], seat))
    enough = style[0] >= NEED
    share = (p for p in close if any(p["champions"].get(c, 0) >= PLAYED for c in champions))
    best = next(share, None) if enough else None
    watch = []
    for c in champions[:CHAMPIONS]:
        p = next((p for p in close if p["champions"].get(c, 0) >= PLAYED), None) if enough else None
        if not p:
            played = (p for p in close if p["champions"].get(c))
            p = max(played, key=lambda p: p["champions"][c], default=None)
        if p:
            games = p["champions"][c]
            watch.append({"champion": c, "pro": p["name"], "team": p["team"], "games": games})
    return {
        "pro": {"name": best["name"], "team": best["team"]} if best else None,
        "alike": alike(style[1], best["style"], seat) if best else [],
        "watch": watch,
    }


def twins(games: list[dict], pros: list[dict]) -> dict[str, dict]:
    """One for each of our people, in the role they play most. `games` is what side() makes."""
    rows: list[list] = [[] for _ in range(5)]
    seats: dict[str, Counter] = {}
    played: dict[tuple[str, int], Counter] = {}
    for g in games:
        info, us = g["info"], 0 if g["info"]["blue"] else 5
        for i in range(10):
            ours = us <= i < us + 5 and info["roster"][i - us]
            name, seat = info["names"][i - us] if ours else None, i % 5
            rows[seat].append((name, numbers(g, info.get("stats"), i)))
            if name:
                seats.setdefault(name, Counter())[seat] += 1
                on = played.setdefault((name, seat), Counter())
                on[spelled(info["champs"][i])] += 1
    level = [leaning(r, seat) for seat, r in enumerate(rows)]
    out = {}
    for name, count in seats.items():
        seat = count.most_common(1)[0][0]
        often = [c for c, n in played[name, seat].most_common() if n >= OURS]
        out[name] = {"seat": seat, **twin(seat, level[seat][name], often, pros)}
    return out
