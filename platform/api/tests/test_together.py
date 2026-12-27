from synergy.analysis.together import together


def side(won, people="ABCDE", kills=(), apart=False, blue=True, minutes=16):
    """Our five stand on one spot unless `apart`. Kills are (killer role, helper roles)."""
    us = 0 if blue else 5

    def spot(i):
        ours = us <= i < us + 5
        x = 1000 + (4000 * (i - us) if apart and ours else 0)
        return [x, 1000, 5000 + (100 if ours else 0), 0, 0]

    return {
        "frames": [[spot(i) for i in range(10)] for _ in range(minutes)],
        "kills": [
            [60, us + k + 1, 9 - us, [us + h + 1 for h in helpers], 0, 0] for k, helpers in kills
        ],
        "info": {
            "blue": blue,
            "win": won,
            "names": [p if p != "?" else f"?{i}" for i, p in enumerate(people)],
            "roster": [p != "?" for p in people],
            "champs": [f"C{i}" for i in range(10)],
        },
    }


def row(rows, *people):
    return next(r for r in rows if r["people"] == list(people))


def test_a_pair_is_measured_from_either_side():
    # Bot kills three times, support is in on two. Top is in on none.
    kills = [(3, [4]), (3, [4, 0]), (3, [])]
    for blue in (True, False):
        found = row(together([side(True, kills=kills, blue=blue)])["roles"], "D", "E")
        assert (found["kills"], found["close"], found["gold"]) == (67, 100, 200)
    # 4,000 apart is out of reach.
    assert row(together([side(True, apart=True)])["roles"], "A", "B")["close"] == 0


def test_a_short_game_has_no_gold_and_no_kills_say_so():
    found = row(together([side(True, minutes=12)])["roles"], "A", "B")
    assert found["gold"] is None and found["kills"] is None


def test_strangers_are_never_part_of_a_pair():
    found = together([side(True, "AB??E")])
    assert [r["people"] for r in found["pairs"]] == [["A", "B"], ["A", "E"], ["B", "E"]]
    assert found["fives"] == [] and len(found["trios"]) == 1


def test_a_pair_is_compared_with_others_in_the_same_roles():
    close, far = side(True), side(True, "XBCDE", apart=True)
    found = row(together([close] * 3 + [far] * 5)["roles"], "A", "B")
    assert (found["games"], found["close"], found["others"]["close"]) == (3, 100, 0)
    assert row(together([close] * 3 + [far] * 4)["roles"], "A", "B")["others"] is None


def test_luck_is_not_called_a_clear_difference():
    def games(won, lost, people):
        return [side(True, people)] * won + [side(False, people)] * lost

    # 6 of 10 against 10 of 20 is nothing.
    assert (
        row(together(games(6, 4, "ABCDE") + games(10, 10, "XBCDE"))["pairs"], "A", "B")["verdict"]
        is None
    )
    # 19 of 20 against 5 of 20 is 4.6 standard errors.
    many = together(games(19, 1, "ABCDE") + games(5, 15, "XBCDE"))
    assert row(many["pairs"], "A", "B")["verdict"] == "better"
    assert row(many["pairs"], "B", "X")["verdict"] == "worse"
    # Seven games are too few to judge, however good.
    assert (
        row(together(games(7, 0, "ABCDE") + games(0, 20, "XBCDE"))["pairs"], "A", "B")["verdict"]
        is None
    )


def test_seats_hold_champions():
    found = together([side(True), side(False), side(True, "BACDE")])
    seat = next(s for s in found["seats"] if (s["person"], s["seat"]) == ("A", 0))
    assert (seat["games"], seat["wins"]) == (2, 1)
    assert seat["champions"] == [{"champion": "C0", "champion_name": "C0", "games": 2, "wins": 1}]
    assert found["fives"] == [{"people": list("ABCDE"), "games": 3, "wins": 2}]
