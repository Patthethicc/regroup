"""Would more games make the draft model better? Learns from more and more games, and asks about
games it hasn't seen. A game it can't judge counts as a guess from the side alone.

uv run python tools/power_test.py real [pro games from Leaguepedia, as JSON]
uv run python tools/power_test.py simulated
"""

import json
import subprocess
import sys
import tempfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy.analysis.champions import tables
from synergy.db import get_engine
from synergy.models import DraftGame

WEB = Path(__file__).resolve().parents[2] / "web"
FOLDS, SEED, AT_ONCE = 5, 7, 6
SIZES = (1000, 2000, 4000, 8000, 16000, 32000, 50000)
rng = np.random.default_rng(SEED)


def chances(jobs: list[tuple[list, list]]) -> list[np.ndarray]:
    """For each (games to learn from, games to call): blue's chance, nan where it can't say."""

    def one(job) -> np.ndarray:
        learn, call = job
        with tempfile.TemporaryDirectory() as folder:
            file = Path(folder) / "job.json"
            made = {"tables": tables(learn), "games": [[p[0] for p in g[2]] for g in call]}
            file.write_text(json.dumps(made), encoding="utf-8")
            subprocess.run(["node", "scripts/power.ts", str(file)], cwd=WEB, check=True)  # noqa: S603, S607
            said = json.loads(Path(f"{file}.out").read_text())
        return np.array([np.nan if x is None else x / 100 for x in said])

    with ThreadPoolExecutor(AT_ONCE) as pool:
        return list(pool.map(one, jobs))


def sig(x):
    return 1 / (1 + np.exp(-x))


def saved(p: np.ndarray, won: np.ndarray, region: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Log loss saved on each game over knowing the side alone, and whether the call was right.
    The side is judged by region, moving every chance by one amount until the average is right."""
    gain, right = np.zeros(len(p)), np.zeros(len(p))
    for r in np.unique(region):
        here = region == r
        blue = won[here].mean()
        right[here] = (blue > 0.5) == won[here]
        ok = here & ~np.isnan(p)
        if not ok.any():
            continue
        x, y, move = np.log(p[ok] / (1 - p[ok])), won[ok], 0.0
        for _ in range(50):
            move += 4 * (y.mean() - sig(x + move).mean())
        q = sig(x + move)
        gain[ok] = np.log(np.where(y, q, 1 - q)) - np.log(np.where(y, blue, 1 - blue))
        right[ok] = (q > 0.5) == y
    return gain, right


def tell(name: str, p, won, region, before=None) -> dict:
    gain, right = saved(p, won, region)

    def about(v):
        return round(float(v.mean()), 5), round(float(1.96 * v.std() / len(v) ** 0.5), 5)

    row = {
        "name": name,
        "called": len(p),
        "judged": round(100 * float((~np.isnan(p)).mean()), 1),
        "right": round(100 * float(right.mean()), 2),
        "side_alone": round(100 * float(saved(np.full(len(p), np.nan), won, region)[1].mean()), 2),
        "saved": about(gain),
        "over_before": about(gain - before) if before is not None else None,
    }
    print(json.dumps(row), flush=True)
    return row | {"gain": gain}


def cross(name: str, games: list, call: np.ndarray, pick, before=None) -> dict:
    """`pick(train)` chooses which of the games outside a fold to learn from."""
    fold = rng_folds(len(games))
    jobs, places = [], []
    for f in range(FOLDS):
        test = np.flatnonzero((fold == f) & call)
        jobs.append((pick(np.flatnonzero(fold != f)), [games[i] for i in test]))
        places.append(test)
    p = np.full(len(games), np.nan)
    for test, said in zip(places, chances(jobs), strict=True):
        p[test] = said
    won = np.array([g[1] for g in games])
    region = np.array([g[3] for g in games])
    return tell(name, p[call], won[call], region[call], before)


def rng_folds(n: int) -> np.ndarray:
    """The same split every time, so sizes are compared on the same games."""
    return np.random.default_rng(SEED).permutation(n) % FOLDS


def real(pro_file: str | None) -> None:
    with Session(get_engine()) as db:
        rows = db.execute(
            select(DraftGame.patch, DraftGame.blue_won, DraftGame.picks, DraftGame.id)
            .where(DraftGame.picks.is_not(None))
            .order_by(DraftGame.id)
        ).all()
    games = [(r[0], r[1], [p[:4] for p in r[2]], r[3].split("_")[0]) for r in rows]
    region = np.array([g[3] for g in games])
    print({str(r): int((region == r).sum()) for r in np.unique(region)}, flush=True)
    every, sea = np.ones(len(games), bool), region == "SG2"

    def some(n, where=every):
        def pick(train):
            train = np.random.default_rng(SEED).permutation(train[where[train]])
            return [games[i][:3] for i in train[:n]]

        return pick

    most = int(len(games) * (1 - 1 / FOLDS))
    before = None
    for n in [s for s in SIZES if s < most] + [most]:
        before = cross(f"all regions, {n}", games, every, some(n), before)["gain"]

    most = int(sea.sum() * (1 - 1 / FOLDS))
    ours = cross(f"SEA games: from {most} SEA", games, sea, some(most, sea))["gain"]
    cross(f"SEA games: from {most} elsewhere", games, sea, some(most, ~sea), ours)
    cross("SEA games: from all elsewhere", games, sea, some(None, ~sea), ours)
    cross("SEA games: from everything", games, sea, some(None), ours)
    newest = np.array([g[0] in newest_two(games) for g in games])
    all_ = cross("all games: everything", games, every, some(None))["gain"]
    cross("all games: two newest patches only", games, every, some(None, newest), all_)
    if pro_file:
        pro = pro_games(pro_file)
        for times in (1, 3):

            def with_pros(train, times=times):
                return some(None)(train) + [g for g in pro for _ in range(times)]

            cross(
                f"all games: everything and {len(pro)} pro games x{times}",
                games,
                every,
                with_pros,
                all_,
            )


def newest_two(games: list) -> set[str]:
    return set(sorted({g[0] for g in games}, key=lambda p: [int(x) for x in p.split(".")])[-2:])


def pro_games(file: str) -> list[tuple]:
    from synergy import facts
    from synergy.analysis.champions import spelled
    from synergy.pros import SEATS

    with Session(get_engine()) as db:
        known = facts.current(db)
        latest = facts.patch(db)
    keys = {c["name"].lower(): spelled(k) for k, c in known["champions"].items()}
    found = defaultdict(dict)
    for r in json.loads(Path(file).read_text(encoding="utf-8")):
        champion, seat = keys.get((r["champion"] or "").lower()), SEATS.get(r["role"])
        if champion and seat is not None and r["side"] in ("1", "2"):
            found[r["game"]][seat + 5 * (r["side"] == "2")] = (champion, r["won"] == "Yes")
    old = latest.split(".")[0] + ".1"  # never the newest patch, so it only adds to the long run
    return [
        (old, g[0][1], [[g[i][0], 0, 0, 0] for i in range(10)])
        for g in found.values()
        if len(g) == 10
    ]


def simulated() -> None:
    """Games drawn from the model's own idea of how much champions, lanes and pairs differ.
    Champions are as popular as in the real games."""
    with Session(get_engine()) as db:
        drafts = db.scalars(select(DraftGame.picks).where(DraftGame.picks.is_not(None))).all()
    names = sorted({p[0] for d in drafts for p in d})
    index = {n: i for i, n in enumerate(names)}
    seen = np.array([[index[p[0]] for p in d] for d in drafts])
    damage = {(p[0], s % 5): p[1:4] for d in drafts for s, p in enumerate(d)}
    k = {
        n: v["value"]
        for n, v in json.loads((WEB / "src/data/model.json").read_text(encoding="utf-8"))[
            "values"
        ].items()
    }
    size, spread, pair = len(names), np.array(k["matchupSpread"]), np.array(k["pairSpread"])
    strength = rng.normal(0, k["strengthSpread"], (5, size))
    lane = {
        (a, b): rng.normal(0, spread[a][b], (size, size)) for a in range(5) for b in range(a, 5)
    }
    duo = {
        (a, b): rng.normal(0, pair[a][b], (size, size)) for a in range(5) for b in range(a + 1, 5)
    }
    for a in range(5):
        lane[a, a] = np.triu(lane[a, a], 1) - np.triu(lane[a, a], 1).T

    def play(n):
        ten = np.stack(
            [
                rng.choice(np.concatenate([seen[:, s], seen[:, s + 5]]), n)
                for s in [0, 1, 2, 3, 4] * 2
            ],
            axis=1,
        )
        x = np.full(n, -k["redSide"])
        for a in range(5):
            x += strength[a][ten[:, a]] - strength[a][ten[:, a + 5]]
            for b in range(a, 5):
                x += lane[a, b][ten[:, a], ten[:, b + 5]]
                if a != b:
                    x -= lane[a, b][ten[:, a + 5], ten[:, b]]
                    x += duo[a, b][ten[:, a], ten[:, b]] - duo[a, b][ten[:, a + 5], ten[:, b + 5]]
        p = sig(x)
        won = rng.random(n) < p
        games = [
            (
                "16.24",
                bool(w),
                [[names[c], *damage.get((names[c], s % 5), (1, 1, 0))] for s, c in enumerate(t)],
            )
            for w, t in zip(won, ten, strict=True)
        ]
        return games, p, won

    call, truth, won = play(20000)
    region, before = np.full(len(call), "x"), None
    sizes = (1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000)
    learn = play(max(sizes))[0]
    for n, p in zip(sizes, chances([(learn[:n], call) for n in sizes]), strict=True):
        before = tell(f"simulated, {n}", p, won, region, before)["gain"]
    tell("simulated, knowing the truth", truth, won, region, before)


if __name__ == "__main__":
    if sys.argv[1:2] == ["simulated"]:
        simulated()
    elif sys.argv[1:2] == ["real"]:
        real(sys.argv[2] if len(sys.argv) > 2 else None)
    else:
        raise SystemExit(__doc__)
