import uuid

from tests.test_games import FIVE, bring_in, game, group, server  # noqa: F401


def person(owner, url, name):
    return next(m["id"] for m in owner.get(url + "/members").json() if m["name"] == name)


def test_everyone_with_games_is_listed_and_can_be_opened(server, group):  # noqa: F811
    owner, url, group_id = group
    for i in range(4):
        server["games"][f"SG2_{i}"] = game(i, won=i < 3)
    bring_in(group_id)
    listed = owner.get(f"{url}/players").json()
    assert {p["name"] for p in listed} == set(FIVE)  # Nia has no games yet
    sol = next(p for p in listed if p["name"] == "Sol")
    assert (sol["position"], sol["games"], sol["wins"], sol["champion"]) == (
        "mid",
        4,
        3,
        "ChampMiddle",
    )

    answer = owner.get(f"{url}/players/{sol['id']}")
    page = answer.json()
    assert (page["games"], page["wins"], page["roles"]) == (4, 3, [["mid", 4, 3]])
    # 2 kills and 3 assists a game; one death in a win and two in a loss
    assert page["average"] == [2.0, 1.2, 3.0]
    assert [g["won"] for g in page["played"]] == [False, True, True, True]  # newest first
    assert page["played"][0]["id"] == "SG2_3" and page["played"][0]["cs"] == 3.7
    assert page["champions"] == [
        {
            "champion": "ChampMiddle",
            "champion_name": "ChampMiddle",
            "games": 4,
            "wins": 3,
            "average": [2.0, 1.2, 3.0],
            "cs": 3.7,
        }
    ]
    part = next(n for n in page["numbers"] if n["label"] == "Part in kills")
    assert (part["all"], part["lately"], part["ranked"]) == ("50%", None, None)
    assert "puuid" not in answer.text and "foe" not in answer.text


def test_numbers_come_from_the_role_played_most(server, group):  # noqa: F811
    owner, url, group_id = group
    for i in range(3):
        server["games"][f"SG2_{i}"] = game(i)
    swapped = [FIVE[4], *FIVE[1:4], FIVE[0]]  # Kai supports once
    server["games"]["SG2_9"] = game(9, ours=swapped)
    bring_in(group_id)
    page = owner.get(f"{url}/players/{person(owner, url, 'Kai')}").json()
    assert page["roles"] == [["top", 3, 3], ["support", 1, 1]]
    assert (page["position"], page["counted"]) == ("top", 3)


def test_players_stay_inside_the_group(server, group, browser):  # noqa: F811
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1)
    bring_in(group_id)
    kai = person(owner, url, "Kai")
    other = browser("Other")
    theirs = f"/api/groups/{other.post('/api/groups', json={'name': 'E'}).json()['id']}"
    assert other.get(f"{url}/players").status_code == 404
    assert other.get(f"{url}/players/{kai}").status_code == 404
    assert other.get(f"{theirs}/players/{kai}").status_code == 404
    assert owner.get(f"{url}/players/{uuid.uuid4()}").status_code == 404
    nia = owner.get(f"{url}/players/{person(owner, url, 'Nia')}").json()
    assert (nia["games"], nia["played"]) == (0, [])


def test_a_first_target_is_never_the_number_they_already_have():
    from synergy.analysis.team import aim

    assert aim("vision", {"best": {"vision": 0.74}, "mean": {"vision": 0.66}}) == ""
    assert (
        aim("vision", {"best": {"vision": 0.9}, "mean": {"vision": 0.66}}) == " First target: 0.9."
    )


def test_each_number_is_placed_beside_the_average_pro():
    from synergy.analysis.team import against_pros

    mean = {"cs15": 146, "cs_late": 8, "deaths15": 0.7, "deaths": 2.7, "share": 60, "vision": 1}
    pros = {"mid": {"mean": mean, "sd": {k: v / 4 for k, v in mean.items()}}}
    # 36 CS short (about 1 standard deviation), pro level in fights, fewer wards only lately.
    game = {"cs15": 110, "cs_late": 7.9, "deaths15": 0.7, "deaths": 2.7, "share": 75}
    past = [("Kai", 2, {**game, "vision": 1.0 if i < 10 else 0.5}, 0) for i in range(20)]
    mine = {"name": "Kai", "seat": "mid", "mean": {**game, "vision": 0.75}}
    made = against_pros(past, mine, pros)
    cs = made["stats"][0]
    assert (cs["you"], cs["pro"], cs["shade"], cs["far"]) == ("110", "146", -1, -1)
    assert cs["at"] == 33.6  # the middle is the average pro, the ends 3 standard deviations away
    assert [s for s in made["stats"] if s["label"] == "In on kills"][0]["at"] == 66.7
    assert made["said"] == [
        "Furthest from pro level: vision a minute and CS at 15.",
        "36 CS fewer by 15 is roughly 720 gold every game.",
        "At pro level or better: in on kills, deaths and early deaths.",
        "Worse in the last 10 games than before: vision a minute.",
    ]
