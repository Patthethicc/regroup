# From flex-review, copyright (c) 2026 gavrieaquino, MIT licence (see synergy/analysis/LICENSE).
"""Checks on made-up games where the right answer is known. No real match data is needed."""



from synergy.analysis.habits import habits
from synergy.analysis.measure import MEASURES, alone, measure, state, swap_minute, win_chance
from synergy.analysis.moments import (
    death_runs,
    first_to_watch,
    last_fight,
    moments,
    name_last,
    pick,
    player_lines,
    score,
    verdict,
)
from synergy.analysis.players import advice, arrow_count, breakdown, numbers
from synergy.analysis.team import pattern
from synergy.analysis.timeline import ROLES, compact, zone

SPOT = {"top": (1200, 12000), "jng": (5000, 8500), "mid": (7400, 7400), "bot": (12800, 1500), "dragon": (9800, 4400)}


def frame(minute: int, blue_gold: int = 0, swap: bool = False, dragon: int = 0) -> list:
    """Ten players in lane. `swap` trades blue's mid and bot; `dragon` sends that many blue players to the pit."""
    order = ["top", "jng", "bot", "mid", "mid"] if swap else ["top", "jng", "mid", "bot", "bot"]
    blue = [SPOT["dragon"] if i < dragon else SPOT[z] for i, z in enumerate(order)]
    red = [SPOT[z] for z in ("top", "jng", "mid", "bot", "bot")]
    return [[*p, 500 + 300 * minute + (blue_gold if i < 5 else 0), 0, 0] for i, p in enumerate(blue + red)]


def game(win: bool = True, blue_gold: int = 100) -> dict:
    return {"frames": [frame(m, blue_gold, swap=m >= 14, dragon=4 if m == 20 else 0) for m in range(31)],
            "kills": [[300, 6, 1, [], 0, 0], [600, 6, 2, [], 0, 0], [700, 1, 6, [], 0, 0], [1210, 1, 7, [], 0, 0]],
            "towers": [[800, 100, "BOT_LANE", "OUTER_TURRET"], [900, 200, "MID_LANE", "OUTER_TURRET"]],
            "monsters": [[1250, 100, "DRAGON"], [1500, 200, "BARON_NASHOR"]],
            "info": {"blue": True, "win": win, "date": 1766400000000}}


PRO_LEVEL = {"cs15": 140, "cs_late": 8, "gold15": 5500, "deaths15": 1, "deaths": 3, "alone": 0.5, "share": 60, "setup": 40, "vision": 1.3, "pinks": 5}
PRO_SD = {"cs15": 14, "cs_late": 1.5, "gold15": 500, "deaths15": 1, "deaths": 2, "alone": 1, "share": 18, "setup": 20, "vision": 0.3, "pinks": 3}
PROS = {r: {"mean": PRO_LEVEL, "sd": PRO_SD, "cs_pace": [9.3 * m for m in range(16)]} for r in ROLES}


def titles(own: tuple = ({}, {}, {}), **changed: float) -> list[str]:
    return [t for t, *_ in advice(game(), 0, {**PRO_LEVEL, "setup_got": 2, "setup_n": 5, **changed}, PROS["top"], own, "top")["work"]]


def test_zones():
    assert [zone(*SPOT[z]) for z in ("top", "mid", "bot", "jng")] == ["top", "mid", "bot", "jungle"]
    assert zone(500, 500) == zone(14300, 14300) == "base"
    assert zone(None, None) == "none"


def test_both_sides_mirror():
    b, r = measure(game(), True), measure(game(), False)
    assert (b["gold15"], r["gold15"]) == (500, -500)
    assert (b["deaths15"], r["deaths15"], b["our_deaths15"]) == (1, -1, 2)
    assert b["firsttower"] and not r["firsttower"] and not b["firstmidtower"] and r["firstbaron"]
    assert b["firstherald"] is None


def test_swap_is_found_only_for_the_team_that_swapped():
    assert (measure(game(), True)["swap"], measure(game(), True)["their_swap"]) == (14, None)
    one_visit = [frame(m, swap=m == 10) for m in range(20)]
    assert swap_minute(one_visit, 0) is None


def test_objective_setup_uses_the_snapshot_before_the_fight():
    d = measure(game(), True)["objectives"][0]
    assert (d["ours"], d["near_us"], d["near_them"], d["lost_us"], d["lost_them"]) == (True, 4, 0, 0, 1)


def test_compact_reads_riot_format():
    pf = {str(i): {"participantId": i, "position": {"x": i, "y": i}, "totalGold": i, "xp": 0, "minionsKilled": 1,
                   "jungleMinionsKilled": 2} for i in range(1, 11)}
    ev = [{"type": "CHAMPION_KILL", "timestamp": 61000, "killerId": 0, "victimId": 1},
          {"type": "BUILDING_KILL", "timestamp": 1, "teamId": 200, "buildingType": "TOWER_BUILDING", "laneType": "MID_LANE"},
          {"type": "ELITE_MONSTER_KILL", "timestamp": 885000, "killerId": 0, "killerTeamId": 300, "monsterType": "HORDE"}]
    c = compact({"info": {"frames": [{"participantFrames": pf, "events": ev}]}}, {i: 11 - i for i in range(1, 11)})
    assert c["frames"][0][9] == [1, 1, 1, 0, 3]
    assert c["kills"][0][1:3] == [0, 10] and c["towers"][0][1] == 100
    assert c["monsters"] == []  # despawned, not taken


PRO = {"levers": {k: {"label": k, "check": {"win": 65}} for k in ("deaths15", "grubs", "firstdragon", "firstherald", "firsttower",
                                                                 "firstmidtower", "firsttothreetowers", "firstbaron")},
       "roles": {"check": {r: {"win": 57} for r in ("top", "jng", "mid", "bot", "sup")}},
       "leads": {"golddiffat15": [{"from": 0, "to": 1000, "held": 56.0}, {"from": 1000, "to": 99999, "held": 80.0}]}}
MAP = {"swap": {"swapped": 80.0, "minute_quartiles": [0, 0, 15, 0, 0]},
       "objectives": {k: {"lost_a_player_just_before": {"took": 30}} for k in ("DRAGON", "BARON_NASHOR")}}


def test_habits_point_the_right_way():
    h = {x["name"]: x for x in habits([measure(game(), True)] * 12, PRO)}
    assert h["Deaths before 15 minutes"]["clear"] and h["firstbaron"]["clear"]
    assert h["Top gold at 15 minutes"]["good"] and h["firsttower"]["good"]
    assert "firstherald" not in h  # nobody took it


MODEL = [0.1, 0.1, 0.05, 0.05, 0.1, 0.1, 0.5]
TYPICAL = {k: {"winners": 1.0 if up else 0.0, "losers": -1.0 if up else 1.0} for k, (_, up) in MEASURES.items()}
FULL_MAP = {"swap": {"minute_quartiles": [13, 14, 15, 16, 19]}, "objectives": {
    k: {"lost_a_player_just_before": {"took": 20}, "players_ahead_near_pit": {str(i): {"took": 50 + 10 * i} for i in range(4)}} for k in ("DRAGON", "BARON_NASHOR")}}


def test_state_and_win_chance_mirror():
    g = game()
    assert state(g, 26, True) == [-v for v in state(g, 26, False)]
    assert all(abs(a + b - 100) < 1e-9 for a, b in zip(win_chance(g, True, MODEL), win_chance(g, False, MODEL)))


def test_alone_needs_two_enemies_and_no_friend_near():
    g = game()
    far, home = (12800, 13000), SPOT["bot"]
    assert alone(g, [600, 6, 1, [7], *far], 0)
    assert not alone(g, [600, 6, 1, [], *far], 0)  # one on one
    assert not alone(g, [600, 6, 4, [7], *home], 0)  # support is there


def test_moments_never_overlap_and_ignore_small_moves():
    mo = moments({}, [50, 50, 50, 60, 70, 69.5, 66, 60, 61.5, 50])
    assert [(m["from"], m["to"], round(m["move"])) for m in mo] == [(2, 4, 20), (5, 7, -10), (8, 9, -12)]


def test_verdict_uses_pro_medians():
    assert [verdict("gold15_top", v, TYPICAL) for v in (1, 0, -1)] == ["right", "between", "wrong"]
    assert [verdict("deaths15", v, TYPICAL) for v in (0, 0.5, 1)] == ["right", "between", "wrong"]


def test_pick_shows_both_directions():
    got = pick([{"from": i, "to": i + 9, "move": m} for i, m in enumerate((-40, -30, -20, 5))], count=2)
    assert [x["move"] for x in got] == [-40, 5]


def test_first_to_watch_skips_the_opening_minutes():
    early, late = {"to": 3, "move": -30}, {"to": 12, "move": -10}
    assert first_to_watch([early, late]) is late
    assert first_to_watch([early]) is early
    assert first_to_watch([{"to": 9, "move": 5}]) is None


def test_player_lines_and_score():
    g = game()
    g["kills"][2][3] = [2, 3]
    top, jungle = player_lines(g, True)[:2]
    assert (top["kills"], top["deaths"], top["assists"], top["share"], top["gold15"]) == (2, 1, 0, 100, 100)
    assert (jungle["kills"], jungle["deaths"], jungle["assists"], jungle["share"]) == (0, 1, 1, 50)
    assert score(g, True) == [("Kills", 2, 2), ("Towers", 1, 1), ("Dragons", 1, 0), ("Barons", 0, 1)]
    assert score(g, False)[0] == ("Kills", 2, 2) and score(g, False)[2] == ("Dragons", 0, 1)


def test_advice_measures_against_the_average_pro():
    assert titles(cs15=100) == ["Farm more in lane"]
    assert titles(deaths15=4) == ["Die less early"]
    assert titles() == []


def test_advice_picks_what_slipped_from_the_players_usual():
    own = ({"cs15": 100, "vision": 0.9}, {"cs15": 10, "vision": 0.1}, {})
    assert titles(own, cs15=100, vision=0.6)[0] == "Ward more"  # usual farm, worse than usual vision
    assert titles(own, cs15=120, vision=1.3) == ["Next step: farm more in lane"]  # better than usual, still short of a pro


def test_supports_are_not_told_to_farm():
    a = {**PROS["sup"]["mean"], "cs15": 5, "cs_late": 0}
    assert advice(game(), 4, a, PROS["sup"], ({}, {}, {}), "sup")["work"] == []


def test_numbers_count_one_player():
    n = numbers(game(), None, 0)
    assert (n["deaths"], n["deaths15"], n["share"], n["gold15"] - numbers(game(), None, 5)["gold15"]) == (1, 1, 100, 100)
    assert len(breakdown({"g": game(), "info": {"names": ["a"] * 5}, "us": 0}, [], PROS)) == 5


def test_arrows_follow_the_distance_to_a_pro():
    # the made-up pro has 140 CS at 15 with a standard deviation of 14
    assert [arrow_count(v, PROS["top"], "cs15") for v in (140, 143, 146, 156, 170, 134, 120, 100)] == [0, 0, 1, 1, 2, -1, -1, -2]


def closing(win: bool, deaths: int) -> dict:
    g = game(win)
    end = 60 * (len(g["frames"]) - 1) + 20
    g["info"] = {"minutes": end / 60}
    g["kills"] = [[end - 70 + 10 * k, 6, k + 1, [], 100, 100] for k in range(deaths)]
    return g


def test_the_last_fight_runs_to_the_result_and_never_leads_the_poster():
    wc = [70.0] * len(closing(False, 4)["frames"])
    x = last_fight(closing(False, 4), wc, True, False)
    assert (x["before"], x["after"], x["move"]) == (70, 0, -70)
    assert last_fight(closing(False, 2), wc, True, False) is None  # no real fight
    assert last_fight(closing(False, 4), wc, True, True) is None  # the winners' deaths are not what ended it
    named = name_last({**x, "story": "", "title": ""}, closing(False, 4), True)
    assert named["title"] == "Lost the last fight 0\u00a0for\u00a04" and "ended the game at" in named["story"]
    small = {"from": 10, "to": 12, "move": -8}
    assert first_to_watch([small, {**x, **named}]) is small


def test_deaths_in_a_row_reset_on_a_kill_or_assist():
    g = {"kills": [[900, 9, 1, [], 0, 0], [100, 6, 1, [], 0, 0], [200, 6, 1, [], 0, 0], [300, 2, 6, [1], 0, 0], [400, 6, 1, [], 0, 0], [500, 7, 1, [], 0, 0]]}
    t = death_runs(g, 1)
    assert t["deaths"] == [[100, 1], [200, 2], [400, 1], [500, 2], [900, 3]] and t["helped"] == [300] and (t["worst"], t["from"], t["to"], t["warn"]) == (3, "6:40", "15:00", True)
    assert death_runs(g, 2) == {"deaths": [], "helped": [300], "worst": 0, "from": None, "to": None, "warn": False}


def test_a_regular_is_compared_with_the_average_pro():
    past = [("a", 0, {"cs15": 110 + i % 2, "gold15": 5000}, {}) for i in range(12)]
    assert [k for k, _ in pattern(past, "a", PROS)["work"]] == ["cs15"]
    assert pattern(past, "b", PROS) is None
