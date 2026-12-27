"""How each regular compares with the average pro in the role they play most, and when the team wins."""

from __future__ import annotations

from collections import Counter

import numpy as np

from synergy.analysis.moments import join
from synergy.analysis.players import CS_GOLD, FEWER, SHORT, arrow_count, judged, place, usual
from synergy.analysis.timeline import ROLES

ROLE = dict(zip(range(5), ("top", "jungle", "mid", "bot", "support")))
MIN_GAMES = 8  # in a role before a player is compared
COLUMNS = (
    ("CS at 15", "cs15", "{:.0f}"),
    ("CS a minute after 15", "cs_late", "{:.1f}"),
    ("Early deaths", "deaths15", "{:.1f}"),
    ("In on kills", "share", "{:.0f}%"),
    ("There before dragon or Baron", "setup", "{:.0f}%"),
    ("Vision a minute", "vision", "{:.1f}"),
    ("Control wards", "pinks", "{:.1f}"),
)
TRY = {
    "cs15": "Push the wave in before leaving lane, and look for the camp or wave on the way back.",
    "cs_late": "Pick up a side wave or camp on the way to each fight.",
    "deaths15": "Back off sooner when the enemy jungler isn't showing.",
    "deaths": "Watch your deaths after 15 and look for the one that repeats.",
    "alone": "Before going past your last ward, check that someone can reach you.",
    "share": "Look at the map after each wave or camp, and move when a fight is starting.",
    "setup": "Start walking about a minute before it spawns.",
    "vision": "Buy a control ward each time you go back, and use your trinket when it's ready.",
    "pinks": "Keep a control ward in your bag, and place it a minute before dragon or Baron.",
}
JUNGLE_TRY = {
    **TRY,
    "cs15": "Clear the camps on one side before looking for a fight.",
    "cs_late": "Take a camp on the way to each fight, and on the way out.",
    "deaths15": "Check where their mid and support are before going into their jungle.",
}


def pattern(past: list, name: str, pros: dict) -> dict | None:
    """A player's averages next to the average pro in the role they play most: what is furthest from pro level."""
    roles = Counter(r for n, r, *_ in past if n == name)
    if not roles or roles.most_common(1)[0][1] < MIN_GAMES:
        return None
    seat, games = roles.most_common(1)[0]
    role, pro = ROLES[seat], pros[ROLES[seat]]
    mean, _, best = usual(past, name, seat)
    gap = {
        k: (-1 if k in FEWER else 1) * (mean[k] - pro["mean"][k]) / max(pro["sd"][k], 1e-6)
        for k in judged(role)
        if k in mean
    }
    order = sorted(gap, key=gap.__getitem__)
    work = [k for k in order if gap[k] <= -SHORT]
    if "deaths15" in work and "deaths" in work:  # say it once
        work.remove(max(("deaths15", "deaths"), key=work.index))
    tips = JUNGLE_TRY if role == "jng" else TRY
    return {
        "name": name,
        "role": ROLE[seat],
        "seat": role,
        "games": games,
        "mean": mean,
        "best": best,
        "gap": gap,
        "work": [(k, tips[k]) for k in work[:2]],
    }


SHOWN = (*COLUMNS[:3], ("Deaths", "deaths", "{:.1f}"), *COLUMNS[3:])
LATELY, MOVED = 10, 0.25  # games, and pro standard deviations before a change is worth saying


def against_pros(past: list, p: dict, pros: dict) -> dict:
    """Every number beside the average pro in the same role, and what that says in a few lines.
    `past` is oldest first."""
    seat, pro = ROLES.index(p["seat"]), pros[p["seat"]]
    mine = [a for n, r, a, _ in past if n == p["name"] and r == seat]
    farmless = ("cs15", "cs_late") if p["seat"] == "sup" else ()
    stats, gap, moved = [], {}, {}
    for label, k, f in SHOWN:
        if k not in p["mean"] or k in farmless:
            continue
        way, sd = -1 if k in FEWER else 1, max(pro["sd"][k], 1e-6)
        gap[label] = way * (p["mean"][k] - pro["mean"][k]) / sd
        had = [a[k] for a in mine if k in a]
        if len(had) >= 2 * LATELY:
            moved[label] = way * float(np.mean(had[-LATELY:]) - np.mean(had[:-LATELY])) / sd
        stats.append(
            {
                "label": label,
                "you": f.format(p["mean"][k]),
                "pro": f.format(pro["mean"][k]),
                "shade": -1 if gap[label] <= -SHORT else 1 if gap[label] >= 0 else 0,
                "far": arrow_count(p["mean"][k], pro, k),
                "at": round(place(p["mean"][k], pro, k), 1),
            }
        )
    order, said = sorted(gap, key=gap.__getitem__), []

    def named(labels: list[str]) -> str:
        return join([x if x.startswith("CS") else x[0].lower() + x[1:] for x in labels])

    if short := [x for x in order if gap[x] <= -SHORT][:3]:
        said.append(f"Furthest from pro level: {named(short)}.")
        fewer = pro["mean"]["cs15"] - p["mean"].get("cs15", 0)
        if "CS at 15" in short:
            said.append(
                f"{fewer:.0f} CS fewer by 15 is roughly {fewer * CS_GOLD:,.0f} gold every game."
            )
    if level := [x for x in reversed(order) if gap[x] >= 0]:
        said.append(f"At pro level or better: {named(level)}.")
    elif order:
        said.append(f"Closest to pro level: {named(order[-1:])}.")
    for word, those in (
        ("Better", [x for x in moved if moved[x] >= MOVED]),
        ("Worse", [x for x in moved if moved[x] <= -MOVED]),
    ):
        if those:
            said.append(f"{word} in the last {LATELY} games than before: {named(those)}.")
    return {"stats": stats, "said": said}


def compare(k: str, p: dict, pros: dict) -> str:
    """'CS at 15: 106, pro average 146'."""
    label, f = {"deaths": ("Deaths", "{:.1f}"), "alone": ("Times caught alone", "{:.1f}")}.get(
        k
    ) or next((t, f) for t, key, f in COLUMNS if key == k)
    return f"{label}: {f.format(p['mean'][k])}, pro average {f.format(pros[p['seat']]['mean'][k])}"


def bands(ms: list[dict], wins: list[bool]) -> list[tuple[str, int, int]]:
    out = []
    for label, lo, hi in (
        ("3,000+ behind", -1e9, -3000),
        ("1,000 to 3,000 behind", -3000, -1000),
        ("Close", -1000, 1000),
        ("1,000 to 3,000 ahead", 1000, 3000),
        ("3,000+ ahead", 3000, 1e9),
    ):
        w = [x for m, x in zip(ms, wins) if "gold15" in m and lo <= m["gold15"] < hi]
        out.append((label, sum(w), len(w)))
    return out


def dragons(ms: list[dict]) -> list[tuple[str, int, int]]:
    d = [o for m in ms for o in m["objectives"] if o["kind"] == "DRAGON"]
    cases = (
        ("Only they lost a player", [o for o in d if o["lost_them"] and not o["lost_us"]]),
        ("Nobody died", [o for o in d if not o["lost_them"] and not o["lost_us"]]),
        ("Only you lost a player", [o for o in d if o["lost_us"] and not o["lost_them"]]),
    )
    return [(label, sum(o["ours"] for o in x), len(x)) for label, x in cases]


def aim(k: str, p: dict) -> str:
    """A first target they already reach in their better games."""
    f = {
        "cs15": "{:.0f}",
        "cs_late": "{:.1f}",
        "vision": "{:.1f}",
        "share": "{:.0f}%",
        "setup": "{:.0f}%",
    }.get(k)
    return (
        f" First target: {f.format(p['best'][k])}."
        if f
        and k in p["best"]
        and p["best"][k] > p["mean"][k] * 1.05
        and f.format(p["best"][k]) != f.format(p["mean"][k])
        else ""
    )
