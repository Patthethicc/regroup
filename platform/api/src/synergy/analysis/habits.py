"""Compare the stack's flex games with what goes with winning in pro games, and rank what costs the most.

The list of habits below is fixed before looking at the stack's games. For each one:
    cost = how far below even the stack is on it, times how much it goes with winning in pro games.
Costs overlap (a lost first tower is also lost gold), so they rank habits; they don't add up.
"""

from __future__ import annotations

import math

import numpy as np

from synergy.analysis.timeline import ROLES

YES_NO = (
    "firstdragon",
    "firstherald",
    "firsttower",
    "firstmidtower",
    "firsttothreetowers",
    "firstbaron",
)
HABITS = 5 + 2 + len(YES_NO)  # lanes, deaths and grubs, firsts
ROLE_NAMES = {"top": "Top", "jng": "Jungle", "mid": "Mid", "bot": "Bot", "sup": "Support"}


def slope(win_pct: float) -> float:
    return math.log(win_pct / (100 - win_pct))


def interval(x: list[float], seed: int = 20261223) -> tuple[float, float]:
    """95% bootstrap interval of the mean."""
    a = np.array(x, dtype=float)
    boot = a[np.random.default_rng(seed).integers(0, len(a), (20000, len(a)))].mean(1)
    return float(np.quantile(boot, 0.025)), float(np.quantile(boot, 0.975))


def chance(x: list[float], seed: int = 20261223) -> float:
    """How often luck alone would put the mean this far from even, either way (random sign flips)."""
    a = np.array(x, dtype=float)
    flips = np.random.default_rng(seed).choice(np.array([-1.0, 1.0]), (40000, len(a)))
    return float((np.sum(np.abs((flips * a).mean(1)) >= abs(a.mean()) - 1e-12) + 1) / 40001)


def habits(ms: list[dict], pro: dict) -> list[dict]:
    """Every habit's value per game in 'log-odds of winning', using the pro weights; negative means it hurts."""
    rows = []

    def add(name: str, detail: str, values: list[float]) -> None:
        if len(values) >= 10:
            lo, hi = interval(values)
            strict = (
                chance(values) * HABITS < 0.05
            )  # 13 habits are checked at once, so luck gets 13 chances
            z = float(np.mean(values))
            rows.append(
                {
                    "name": name,
                    "detail": detail,
                    "n": len(values),
                    "cost": 50 - 100 / (1 + math.exp(-z)),
                    "clear": strict and z < 0,
                    "likely": hi < 0,
                    "good": strict and z > 0,
                    "likely_good": lo > 0,
                }
            )

    lv = pro["levers"]
    for i, r in enumerate(ROLES):
        v = [m[f"gold15_{r}"] for m in ms if "gold15" in m]
        if v:
            w = slope(pro["roles"]["check"][r]["win"]) / 500
            add(
                f"{ROLE_NAMES[r]} gold at 15 minutes",
                f"{np.mean(v):+,.0f} gold against their lane opponent",
                [x * w for x in v],
            )
    v = [m["deaths15"] for m in ms if "deaths15" in m]
    if v:
        own = np.mean([m["our_deaths15"] for m in ms if "our_deaths15" in m])
        add(
            "Deaths before 15 minutes",
            f"{own:.1f} a game, {np.mean(v):+.1f} against the other team",
            [-x / 2 * slope(lv["deaths15"]["check"]["win"]) for x in v],
        )
    v = [m["grubs"] for m in ms]
    add(
        "Void Grubs",
        f"{np.mean(v):+.1f} a game against the other team",
        [x / 3 * slope(lv["grubs"]["check"]["win"]) for x in v],
    )
    for k in YES_NO:
        got = [m[k] for m in ms if m.get(k) is not None]
        if got:
            w = slope(lv[k]["check"]["win"])
            add(
                lv[k]["label"],
                f"you got it in {100 * np.mean(got):.0f}% of games",
                [w if x else -w for x in got],
            )
    return sorted(rows, key=lambda r: -r["cost"])
