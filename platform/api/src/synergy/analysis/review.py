"""One game, from one group's side."""

from __future__ import annotations

import json
from functools import cache
from pathlib import Path

from synergy.analysis import wards
from synergy.analysis.measure import measure, win_chance
from synergy.analysis.moments import (
    death_runs,
    describe,
    first_to_watch,
    last_fight,
    moments,
    name_last,
    pick,
    player_lines,
    score,
    verdict,
)
from synergy.analysis.players import breakdown, game_rows
from synergy.analysis.replay import replay
from synergy.analysis.timeline import compact, extras

VERSION = 2  # raise when shrink() keeps something new; the worker then goes over old games again
POSITIONS = ("top", "jungle", "mid", "bot", "support")


@cache
def table(name: str) -> dict:
    path = Path(__file__).parent / "data" / f"{name}.json"
    return json.loads(path.read_text(encoding="utf-8"))


def shrink(slots: dict[int, dict], info: dict, timeline: dict) -> dict:
    """Keeps what the analysis needs of Riot's answers, about a fortieth of their size."""
    order = {p["participantId"]: slot for slot, p in slots.items()}
    ten = [slots[i] for i in range(1, 11)]
    stats = [
        {
            "cs": p["totalMinionsKilled"] + p["neutralMinionsKilled"],
            "vision": p["visionScore"],
            "pinks": p.get("visionWardsBoughtInGame", 0),
            "damage": p["totalDamageDealtToChampions"],
        }
        for p in ten
    ]
    return {
        **compact(timeline, order),
        **extras(timeline, order),
        "wards": wards.placed(timeline, order),
        "info": {
            "date": info["gameCreation"],
            "minutes": info["gameDuration"] / 60,
            "blue_won": ten[0]["win"],
            "champs": [p["championName"] for p in ten],
            "stats": stats,
        },
    }


def side(game: dict, blue: bool, people: list[str | None]) -> dict:
    """The game as one group sees it. `people`: an ID for each of our five, None for strangers."""
    info = game["info"]
    # A stranger's name is only good for one game, so two of them never look like one person.
    names = [p or f"?{info['date']}-{i}" for i, p in enumerate(people)]
    ours = {
        "blue": blue,
        "win": info["blue_won"] == blue,
        "roster": [p is not None for p in people],
        "names": names,
    }
    return {**game, "info": {**info, **ours}}


def champion(key: str) -> str:
    return table("champions").get("Fiddlesticks" if key == "FiddleSticks" else key, key)


def prepare(g: dict, past: list) -> dict:
    """Works everything out once. `past` holds rows from earlier games only, so a later game never
    changes an older review."""
    info, blue = g["info"], g["info"]["blue"]
    bench, pro_map = table("pro_benchmarks"), table("pro_map")
    champs = [champion(c) for c in info["champs"]]
    m, wc = measure(g, blue), win_chance(g, blue, bench["model"])
    found, end = moments(g, wc), last_fight(g, wc, blue, info["win"])
    if end:
        found = [x for x in found if x["to"] <= end["from"]]
    told = [describe(g, x, blue, champs, pro_map, m["objectives"]) for x in found]
    swings = pick(told, 4 if end else 5)
    if end:
        last = describe(g, end, blue, champs, pro_map, m["objectives"])
        swings.append(name_last(last, g, blue))
        wc = [*wc[:-1], end["after"]]  # the chart ends where the game did
    d = {
        "g": g,
        "info": info,
        "champs": champs,
        "m": m,
        "wc": wc,
        "swings": swings,
        "us": 0 if blue else 5,
    }
    return {**d, "players": breakdown(d, past, bench["players"])}


def prepare_all(games: list[dict]) -> list[dict]:
    """Oldest first, each judged with only the games before it."""
    past: list = []
    out = []
    for g in sorted(games, key=lambda g: g["info"]["date"]):
        out.append(prepare(g, past))
        past += game_rows(g)
    return out


def headline(win: bool, wc: list[float], minutes: float) -> str:
    if win and min(wc) < 30:
        return f"Won from {min(wc):.0f}%"
    if not win and max(wc) > 70:
        return f"Lost from {max(wc):.0f}%"
    return f"{'Won' if win else 'Lost'} in {minutes:.0f} min"


def habit_rows(m: dict) -> list[dict]:
    typical, rows = table("pro_benchmarks")["typical"], []

    def fewer(key: str) -> str:
        return f"{abs(typical[key]['winners']):.0f} fewer than them"

    if "deaths15" in m:
        ours = m["our_deaths15"]
        theirs = ours - m["deaths15"]
        rows.append(
            ("deaths15", "Deaths before 15 minutes", f"{ours}", f"{theirs}", fewer("deaths15"))
        )
    rows.append(
        ("alone", "Times caught alone", f"{m['our_alone']}", f"{m['their_alone']}", fewer("alone"))
    )
    if "setup" in m:
        near = [
            sum(o[k] for o in m["objectives"]) / len(m["objectives"])
            for k in ("near_us", "near_them")
        ]
        usual = f"{typical['setup']['winners']:.1f} more than them"
        label = "Players there before dragon or Baron"
        rows.append(("setup", label, f"{near[0]:.1f}", f"{near[1]:.1f}", usual))
    shade = {"right": 1, "between": 0, "wrong": -1}
    return [
        {
            "key": k,
            "label": label,
            "us": us,
            "them": them,
            "typical": usual,
            "shade": shade[verdict(k, m[k], typical)],
        }
        for k, label, us, them, usual in rows
    ]


def swap_text(m: dict) -> str:
    q = table("pro_map")["swap"]["minute_quartiles"]
    ours = (
        f"Your bot lane moved to mid at minute {m['swap']}."
        if m["swap"]
        else "Your bot lane never moved to mid."
    )
    return f"{ours} Most pro teams do it between minutes {q[0]:.0f} and {q[4]:.0f}."


def page(d: dict) -> dict:
    """What the app shows for one game. Players carry the IDs given to side(), never names."""
    g, info, us, lead = d["g"], d["info"], d["us"], first_to_watch(d["swings"])
    ours = []
    for i, (line, p) in enumerate(zip(player_lines(g, us == 0), d["players"], strict=True)):
        known = info["roster"][i]
        run = death_runs(g, us + i + 1)
        ours.append(
            {
                "position": POSITIONS[i],
                "champion": info["champs"][us + i],
                "champion_name": d["champs"][us + i],
                "person": info["names"][i] if known else None,
                **{k: line[k] for k in ("kills", "deaths", "assists", "gold15", "alone")},
                # Advice is only for people in the group.
                "good": p["good"] if known else [],
                "work": [{"title": a, "text": b, "tip": c} for a, b, c in p["work"]]
                if known
                else [],
                "stats": [
                    {
                        k: t[k]
                        for k in ("label", "you", "pro", "usual", "shade", "far", "at", "usual_at")
                    }
                    for t in p["table"]
                ],
                "tilt": {k: run[k] for k in ("worst", "from", "to")} if run["warn"] else None,
            }
        )
    levers, m = table("pro_levers")["levers"], d["m"]
    firsts = ("firstdragon", "firstherald", "firsttower", "firstmidtower", "firstbaron")
    return {
        "won": info["win"],
        "headline": headline(info["win"], d["wc"], info["minutes"]),
        "seconds": round(info["minutes"] * 60),
        "score": [{"label": a, "us": b, "them": c} for a, b, c in score(g, us == 0)],
        "chance": [round(float(v), 1) for v in d["wc"]],
        "swings": [
            {
                "at": round(max(0, x["start"])),
                "good": x["move"] > 0,
                "title": x["title"],
                "story": x["story"],
                "pro": x["pro"],
                "before": round(x["before"]),
                "after": round(x["after"]),
                "from": x["from"],
                "to": x["to"],
                "snap": x["snap"],
                "last": bool(x.get("last")),
            }
            for x in d["swings"]
        ],
        "watch": next((i for i, x in enumerate(d["swings"]) if x is lead), None),
        "habits": habit_rows(m),
        "firsts": [
            {
                "label": levers[k]["label"],
                "us": bool(m[k]),
                "pro": round(levers[k]["check"]["win"]),
            }
            for k in firsts
            if m.get(k) is not None
        ],
        "swap": swap_text(m),
        "players": ours,
        "opponents": [
            {
                "position": POSITIONS[i],
                "champion": info["champs"][5 - us + i],
                "champion_name": d["champs"][5 - us + i],
            }
            for i in range(5)
        ],
        "replay": replay(g, us, info["minutes"] * 60),
    }
