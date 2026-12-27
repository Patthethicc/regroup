"""Twenty pairs of plays from a group's newest three games: which one cost us more?

The idea and the page come from flex-review's coach_quiz.py. Its neural network isn't in that
repository, so prices here come from this app's own win-chance formula (gold, XP, towers, dragons,
Baron): how far one play alone moves it. Don't open the key before answering.

Run from platform/api:  python tools/coach_quiz.py make
                        python tools/coach_quiz.py score ABBA...   (S = can't say)
"""

import json
import math
import random
import sys
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy.analysis.measure import state
from synergy.analysis.review import champion, table
from synergy.db import get_engine
from synergy.games import unpack
from synergy.models import GroupMatch, Match

OUT = Path(__file__).parents[2] / "private"
SPLIT, SMALLEST = (7, 7, 6), 1.0  # pairs for each game; points two prices must differ by


def chance(s: list[float], model: list[float]) -> float:
    return 100 / (1 + math.exp(-sum(a * b for a, b in zip(s, model, strict=True))))


def costs(g: dict, blue: bool, model: list[float]) -> list[dict]:
    us, theirs = (0, 200) if blue else (5, 100)
    names = [champion(c) for c in g["info"]["champs"]]
    out = []

    def add(
        sec: float, text: str, gold: float = 0, tower: int = 0, dragon: int = 0, baron: int = 0
    ):
        minute = min(int(sec // 60), len(g["frames"]) - 1)
        if minute < 2:  # the formula starts at two minutes
            return
        before = state(g, minute, blue)
        f = g["frames"][minute]
        total = sum(p[2] for p in f)
        after = list(before)
        after[0] -= gold / 1000
        after[1] = 100 * (after[0] * 1000) / (total + gold)
        after[4] -= tower
        after[5] -= dragon
        after[6] -= baron
        kills = [
            sum(k[0] < sec and (k[2] > 5) == (s == 0) for k in g["kills"]) for s in (us, 5 - us)
        ]
        lead = before[0]
        said = (
            f"{abs(lead):.1f}k gold {'ahead' if lead > 0 else 'behind'}"
            if abs(lead) >= 0.1
            else "gold even"
        )
        price = chance(before, model) - chance(after, model)
        out.append(
            {
                "second": sec,
                "text": text,
                "state": f"kills {kills[0]} to {kills[1]}, {said}",
                "price": price,
            }
        )

    paid = {
        (round(t, 1), victim): bounty + shutdown for t, victim, bounty, shutdown in g["kill_gold"]
    }
    for t, _, victim, helpers, *_ in g["kills"]:
        if us < victim <= us + 5:
            gold = paid.get((round(t, 1), victim), 300) + (150 if helpers else 0)
            add(t, f"{names[victim - 1]} died", gold)
    for i, (t, team, *_) in enumerate(sorted(g["towers"])):
        if team == theirs:
            add(t, "They took the first tower" if i == 0 else "They took a tower", 500, tower=1)
    for t, team, kind in g["monsters"]:
        if team == theirs and kind == "DRAGON":
            add(t, "They took a dragon", dragon=1)
        elif team == theirs and kind == "BARON_NASHOR":
            add(t, "They took Baron", 1500, baron=1)
    return [x for x in out if x["price"] > 0]


def pairs(found: list[dict], count: int, rng: random.Random) -> list[list[dict]]:
    left, out = found[:], []
    rng.shuffle(left)
    while left and len(out) < count:
        a = left.pop()
        b = next((x for x in left if abs(x["price"] - a["price"]) >= SMALLEST), None)
        if b:
            left.remove(b)
            out.append(rng.sample([a, b], 2))
    return out


def make() -> None:
    if (OUT / "coach_quiz_key.json").exists():
        raise SystemExit("The quiz has already been made.")
    model, rng = table("pro_benchmarks")["model"], random.Random(20261227)  # noqa: S311
    with Session(get_engine()) as db:
        rows = db.execute(
            select(Match, GroupMatch.blue)
            .join(GroupMatch)
            .where(Match.state == "ready")
            .order_by(Match.played_at.desc())
            .limit(3)
        ).all()
        games, key = [], []
        for (match, blue), count in zip(rows, SPLIT, strict=True):
            g = unpack(match.facts)
            info = g["info"]
            five = info["champs"][:5] if blue else info["champs"][5:]
            found = pairs(costs(g, blue, model), count, rng)
            won = "Win" if info["blue_won"] == blue else "Loss"
            title = f"{won}, {info['minutes']:.0f} min: {', '.join(map(champion, five))}"
            asked = [
                [
                    [f"{int(x['second'] // 60)}:{int(x['second'] % 60):02}", x["text"], x["state"]]
                    for x in p
                ]
                for p in found
            ]
            games.append([title, asked])
            key += [[round(x["price"], 2) for x in p] for p in found]
    OUT.mkdir(exist_ok=True)
    (OUT / "coach_quiz.json").write_text(json.dumps(games), encoding="utf-8")
    (OUT / "coach_quiz_key.json").write_text(json.dumps(key), encoding="utf-8")
    print(len(key), "pairs")


def score(answers: str) -> None:
    key = json.loads((OUT / "coach_quiz_key.json").read_text(encoding="utf-8"))
    if len(answers) != len(key) or set(answers) - set("ABS"):
        raise SystemExit(f"Needs {len(key)} letters, each A, B or S.")
    said = [(a, "A" if x > y else "B") for a, (x, y) in zip(answers, key, strict=True) if a != "S"]
    print(
        f"Agreed on {sum(a == b for a, b in said)} of {len(said)},",
        f"{len(key) - len(said)} not answered.",
    )
    for n, (a, (x, y)) in enumerate(zip(answers, key, strict=True), 1):
        if a not in ("S", "A" if x > y else "B"):
            print(f"{n}. you {a}; prices A {x:.1f}, B {y:.1f}")


if __name__ == "__main__":
    make() if sys.argv[1] == "make" else score(sys.argv[2].upper())
