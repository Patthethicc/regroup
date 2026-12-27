"""Where a group wards, on one map with the group at the bottom left.

Riot says when a ward was placed and by whom, but not where. Positions are saved once a minute, so
only wards placed within 3 seconds of one are used, at the place where the player stood. The method
is flex-review's (MIT).
"""

from __future__ import annotations

from collections import Counter

from synergy.analysis.timeline import ROLES, zone

# A trinket and the support's item place the same kind of ward. Farsight trinkets are thrown from
# far away, so where the player stood says nothing.
KINDS = {"YELLOW_TRINKET": "ward", "SIGHT_WARD": "ward", "CONTROL_WARD": "control"}
CLOSE, LANE_ENDS = 3, 14 * 60  # seconds
WIDE, HIGH = 14870, 14980


def placed(timeline: dict, order: dict[int, int]) -> list[list]:
    """[second, player 1 to 10, kind] for each ward."""
    return [
        [round(e["timestamp"] / 1000, 1), order[e["creatorId"]], KINDS[e["wardType"]]]
        for f in timeline["info"]["frames"]
        for e in f["events"]
        if e["type"] == "WARD_PLACED" and e.get("wardType") in KINDS and e.get("creatorId") in order
    ]


def pros(found: dict) -> dict:
    """Where pros ward, by role and phase, from flex-review's count of 1,768 pro games.
    Both sides of the map together: the names are already seen from the team's own side."""
    out = {}
    for seat, role in enumerate(ROLES):
        for phase in ("lane", "later"):
            kinds = {}
            for kind in ("normal", "control"):
                maps = [
                    m
                    for s in ("blue", "red")
                    if (m := found["maps"].get(f"{s}|{role}|{kind}|{phase}"))
                ]
                n, places = sum(m["n"] for m in maps), Counter()
                for m in maps:
                    places.update({name: share * m["n"] / n for name, share in m["top"]})
                kinds[kind] = [[name, round(share)] for name, share in places.most_common(3)]
            out[f"{seat}|{phase}"] = kinds
    return out


def data(games: list[dict]) -> dict:
    """Points in thousandths of the map, by role and phase: [x, y, 1 for a control ward].
    `total` counts every ward, also those whose place isn't known."""
    maps: dict[str, dict] = {}
    for g in games:
        us = 0 if g["info"]["blue"] else 5
        for second, player, kind in g.get("wards", []):
            seat = player - 1 - us
            if not 0 <= seat < 5 or not g["info"]["roster"][seat]:
                continue
            key = f"{seat}|{'lane' if second < LANE_ENDS else 'later'}"
            here = maps.setdefault(key, {"total": 0, "at": []})
            here["total"] += 1
            minute = round(second / 60)
            # The last position is saved when the game ends, not on the minute.
            if minute >= len(g["frames"]) - 1 or abs(second - 60 * minute) > CLOSE:
                continue
            x, y = g["frames"][minute][player - 1][:2]
            if x is None or zone(x, y) == "base":
                continue
            x, y = (WIDE - x, HIGH - y) if us else (x, y)
            here["at"].append(
                [round(1000 * x / WIDE), round(1000 - 1000 * y / HIGH), int(kind == "control")]
            )
    return maps
