# From flex-review, copyright (c) 2026 gavrieaquino, MIT licence (see synergy/analysis/LICENSE).
"""Checks on the patterns page with made-up games."""

from collections import Counter

import pytest

from synergy.analysis.patterns import by_kind, clear, kept, loss_type, place, sessions, setups
from synergy.analysis.timeline import PITS
from tests.test_analysis_review import game as made_up

FLAT = [50.0] * 31


def curve(**at: float) -> list[float]:
    wc = list(FLAT)
    for m, v in at.items():
        wc[int(m[1:]):] = [v] * (31 - int(m[1:]))
    return wc


@pytest.mark.parametrize(("wc", "barons", "want"), [
    (curve(m10=71, m20=20), [], "lead"), (curve(m10=70, m20=20), [], "slow"), (curve(m12=39), [1500], "early"), (curve(m12=39, m20=50, m22=10), [], "slow"),
    (curve(m22=20), [1290], "baron"), (curve(m22=20), [], "slow"), (curve(m22=20, m26=55, m27=10), [1290], "late"), (curve(m28=10), [], "late"), ([50.0, 45.0, 30.0], [], "early")])
def test_each_loss_gets_the_first_type_that_fits(wc, barons, want):
    assert loss_type(wc, barons) == want


def test_a_small_gap_is_not_called_clear():
    assert not clear(29, 51, 31, 58) and not clear(0, 5, 2, 5) and clear(40, 50, 10, 50) and not clear(1, 0, 1, 5)


def test_setups_mirror_red_side_around_the_pit():
    g = made_up()
    blue, red = setups(g, 0), setups(g, 5)
    assert [o["took"] for o in blue] == [True, False] and [o["took"] for o in red] == [False, True]
    assert all(b["gap"] == -r["gap"] for b, r in zip(blue, red))
    (x0, y0), m = PITS["DRAGON"], ((1250 - 15) // 60)
    for spot, there in zip(red[0]["spots"], red[0]["there"]):
        assert ((spot[0] - x0) ** 2 + (spot[1] - y0) ** 2 <= 3500**2) == there  # mirroring keeps the distance to the pit
    g["frames"][m][5][:2] = [14300, 14300]  # their fountain becomes the bottom left one
    x, y = setups(g, 5)[0]["spots"][0]
    assert x < 1500 and y < 1500 and setups(g, 5)[0]["places"][0] == "base"
    one = by_kind(blue)["DRAGON"]
    assert one["n"] == 1 and sum(one["places"].values()) == 5 and sum(o["n"] for o in one["took"].values()) == 1


def test_a_long_break_starts_a_new_session():
    at = [{"info": {"date": h * 3_600_000, "minutes": 30}} for h in (0, 1, 4.4, 7.9, 8.5)]
    assert sessions(at) == [[0, 1, 2], [3, 4]] and sessions([]) == []


def test_only_what_repeats_in_most_games_is_kept():
    assert [x[0] for x in kept(Counter({"a": 3, "b": 2, "c": 1}), 4)] == ["a"]


def test_places():
    spots = {"base": (500, 500), "theirs": (14300, 14300), "top": (1500, 9000), "mid": (7400, 7400), "ours": (4000, 8000)}
    assert {k: place(*v, False) for k, v in spots.items()} == {k: k for k in spots} and place(7400, 7400, True) == "pit" and place(9000, 12000, False) == "theirs"


def test_tilt_is_only_called_clear_when_losses_come_in_rows():
    from synergy.analysis.trends import tilt

    steady = tilt([[True, False, True, False, True, False]] * 6)
    assert (steady["after_win"], steady["after_loss"]) == ([0, 18], [12, 12])
    assert not steady["clear"]
    rows = tilt([[True] * 3 + [False] * 3] * 6)
    assert rows["clear"] and rows["after_two"] == [0, 6]


def test_pro_wards_join_both_sides_of_the_map():
    from synergy.analysis.review import table
    from synergy.analysis.wards import pros

    found = pros(table("pro_wards"))
    assert set(found) == {f"{s}|{p}" for s in range(5) for p in ("lane", "later")}
    assert found["3|lane"]["control"][0][0] == "bot lane, our side"
    small = {"maps": {"blue|top|normal|lane": {"n": 1, "top": [["a", 50]]}}}
    small["maps"]["red|top|normal|lane"] = {"n": 3, "top": [["a", 10], ["b", 30]]}
    assert pros(small)["0|lane"]["normal"] == [["b", 22], ["a", 20]]
