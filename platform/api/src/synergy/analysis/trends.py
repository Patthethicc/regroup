"""What repeats across a group's games."""

from __future__ import annotations

import random
from collections import Counter
from itertools import pairwise

from synergy.analysis import deaths, patterns, throws, wards
from synergy.analysis.habits import habits
from synergy.analysis.players import game_rows
from synergy.analysis.review import POSITIONS, champion, page, prepare_all, table
from synergy.analysis.team import against_pros, aim, bands, compare, dragons, pattern

NEED = 10  # games before anything is said


def trends(games: dict[str, dict]) -> dict:
    """`games` holds what side() made of each game, by its ID."""
    ids = sorted(games, key=lambda i: games[i]["info"]["date"])
    ready = prepare_all([games[i] for i in ids])
    wins = [bool(d["info"]["win"]) for d in ready]
    out = {"games": len(ids), "wins": sum(wins), "needed": NEED, "last": wins[-20:]}
    if len(ids) < NEED:
        return out
    pro = table("pro_habits")
    pages = []
    for i, d in zip(ids, ready, strict=True):
        shown = page(d)
        for p in shown["players"]:
            p["name"] = p["person"] or "Sub"
        pages.append({"id": i, "win": shown["won"], **shown})
    found = patterns.collect(ready, pages, table("pro_setup"), None)
    thrown = throws.data(ready, pro["throws"])
    for kinds in (found["losses"], thrown["starts"]):
        for kind in kinds:  # these number the games from 1, oldest first
            for g in kind["games"]:
                g["id"] = ids[g["id"] - 1]
    ms = [d["m"] for d in ready]
    return {
        **out,
        "habits": [
            {
                "name": h["name"],
                "detail": h["detail"],
                "cost": round(h["cost"], 1),
                "verdict": "costs you"
                if h["clear"]
                else "a strength"
                if h["good"]
                else "may cost you"
                if h["likely"]
                else "may be a strength"
                if h["likely_good"]
                else "not clear",
            }
            for h in habits(ms, table("pro_levers"))
        ],
        "gold": [{"label": a, "won": b, "of": c} for a, b, c in bands(ms, wins)],
        "dragons": [{"label": a, "won": b, "of": c} for a, b, c in dragons(ms)],
        "losses": found["losses"],
        "leads": thrown,
        "setups": found["setups"],
        "sessions": [
            {
                "when": s["when"],
                "games": s["ids"],
                "wins": s["wins"],
                "habits": s["habits"],
                "players": [
                    {"person": p["name"], "title": p["title"], "count": p["count"]}
                    for p in s["players"]
                ],
                "better": s["better"],
                "watch": s["watch"],
            }
            for s in found["sessions"]
        ],
        "deaths": deaths.data(ready, pro["deaths"]),
        "wards": wards.data([d["g"] for d in ready]),
        "pro_wards": wards.pros(table("pro_wards")),
        "tilt": tilt([[wins[i] for i in run] for run in patterns.sessions(ready)]),
        "players": people(ready),
    }


DRAWS, UNLIKELY = 2000, 0.05


def tilt(runs: list[list[bool]]) -> dict:
    """Do losses come in rows? Wins after a win, after a loss and after two, inside one session.
    It is only called clear when the same sessions in a random order rarely show as much."""

    def after(runs: list) -> tuple[list[int], list[int]]:
        pairs = [(a, b) for r in runs for a, b in pairwise(r)]
        won, lost = ([b for a, b in pairs if a is was] for was in (True, False))
        return [sum(won), len(won)], [sum(lost), len(lost)]

    def gap(won: list[int], lost: list[int]) -> float:
        return won[0] / max(1, won[1]) - lost[0] / max(1, lost[1])

    won, lost = after(runs)
    third = [c for r in runs for a, b, c in zip(r, r[1:], r[2:], strict=False) if not a and not b]
    rng, real = random.Random(1), gap(won, lost)  # noqa: S311
    drawn = [gap(*after([rng.sample(r, len(r)) for r in runs])) for _ in range(DRAWS)]
    chance = (1 + sum(d >= real for d in drawn)) / (DRAWS + 1)
    return {
        "after_win": won,
        "after_loss": lost,
        "after_two": [sum(third), len(third)],
        "clear": chance < UNLIKELY,
    }


def people(ready: list[dict]) -> list[dict]:
    """The regulars, most games first, against the average pro in the role they play most."""
    pros = table("pro_benchmarks")["players"]
    past = [row for d in ready for row in game_rows(d["g"])]
    seats: Counter = Counter()
    champs: dict[str, Counter] = {}
    won: Counter = Counter()
    for d in ready:
        info = d["info"]
        for i, (name, known) in enumerate(zip(info["names"], info["roster"], strict=True)):
            if known:
                seats[name] += 1
                key = (POSITIONS[i], info["champs"][d["us"] + i])
                champs.setdefault(name, Counter())[key] += 1
                won[(name, *key)] += bool(info["win"])
    out = []
    for name, count in seats.most_common():
        p = pattern(past, name, pros)
        beside = against_pros(past, p, pros) if p else {"stats": [], "said": []}
        out.append(
            {
                "person": name,
                "games": count,
                "position": p["role"] if p else champs[name].most_common(1)[0][0][0],
                **beside,
                "work": [
                    {"text": f"{compare(k, p, pros)}.{aim(k, p)}", "tip": tip}
                    for k, tip in p["work"]
                ]
                if p
                else [],
                "champions": [
                    {
                        "position": role,
                        "champion": key,
                        "champion_name": champion(key),
                        "games": n,
                        "wins": won[(name, role, key)],
                    }
                    for (role, key), n in champs[name].most_common(6)
                ],
            }
        )
    return out
