import gzip
import json
from datetime import timedelta

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import func, select, update

from synergy import games, jobs
from synergy import riot as client_code
from synergy.models import Group, Match, MatchPlayer, Membership, User, now

FIVE = ["Kai", "Rin", "Sol", "Mika", "Teo"]
LANES = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]


def game(number, ours=FIVE, blue=True, won=True, seconds=1800, lanes=LANES):
    """A finished game as Riot tells it. Ours are listed backwards, to prove order is ignored."""

    def side(names, team, win):
        return [
            {
                "puuid": f"puuid-{name}",
                "teamId": team,
                "teamPosition": lane,
                "win": win,
                "championName": f"Champ{lane.title()}",
                "championId": 1,
                "kills": 2,
                "deaths": 1 if win else 2,
                "assists": 3,
                "totalMinionsKilled": 100,
                "neutralMinionsKilled": 10,
                "goldEarned": 9000,
            }
            for name, lane in zip(names, lanes, strict=True)
        ][::-1]

    mine, theirs = (100, 200) if blue else (200, 100)
    people = side(ours, mine, won) + side([f"foe{i}" for i in range(5)], theirs, not won)
    for i, p in enumerate(people, 1):
        p.update(participantId=i, visionScore=20, totalDamageDealtToChampions=15000)
    return {
        "info": {
            "gameCreation": 1_798_000_000_000 + number * 1000,
            "gameDuration": seconds,
            "gameVersion": "16.24.846.9498",
            "queueId": 440,
            "participants": people,
        }
    }


@pytest.fixture
def server(monkeypatch, settings):
    """A pretend Riot with games in it."""
    state = {"games": {}, "status": {}, "asked": [], "timeline": timeline()}

    def answer(request):
        path = request.url.path
        state["asked"].append(path)
        for part, status in state["status"].items():
            if part in path:
                return httpx.Response(status, json={})
        if path.endswith("/ids"):
            who, start = path.split("/")[-2], int(request.url.params["start"])
            assert request.url.params["queue"] == "440"
            theirs = [
                i
                for i, g in state["games"].items()
                if any(p["puuid"] == who for p in g["info"]["participants"])
            ]
            newest = sorted(theirs, key=lambda i: int(i.split("_")[1]), reverse=True)
            return httpx.Response(200, json=newest[start : start + 100])
        if path.endswith("/timeline"):
            return httpx.Response(200, json=state["timeline"])
        found = state["games"].get(path.split("/")[-1])
        return httpx.Response(200 if found else 404, json=found)

    settings("riot_api_key", SecretStr("test-key"))
    monkeypatch.setattr(client_code, "transport", httpx.MockTransport(answer))
    monkeypatch.setattr(client_code, "PACE", timedelta(0))
    monkeypatch.setattr(client_code.time, "sleep", lambda s: None)
    return state


@pytest.fixture
def group(browser, db):
    """Five friends with confirmed Riot IDs, and one without."""
    owner = browser("Kai")
    group_id = owner.post("/api/groups", json={"name": "Friends"}).json()["id"]
    url = f"/api/groups/{group_id}"
    for name in [*FIVE[1:], "Nia"]:
        link = owner.post(f"{url}/invites", json={"role": "player"}).json()["url"]
        browser(name).post(f"/api/invites/{link.rsplit('/', 1)[1]}/accept")
    for name in FIVE:
        db.execute(
            update(User)
            .where(User.name == name)
            .values(riot_name=name, riot_tag="SG2", riot_puuid=f"puuid-{name}")
        )
    db.commit()
    return owner, url, group_id


def bring_in(group_id):
    games.check_group(group_id)
    games.import_waiting()


def timeline(minutes=30, ahead=100):
    """Everybody farms evenly. Participants 1 to 5 fall behind by a baron and three deaths at 20."""

    def frame(m):
        extra = {i: (ahead * m if i <= 5 and m < 20 else 0) for i in range(1, 11)}
        return {
            str(i): {
                "participantId": i,
                "position": {"x": 1000 * i, "y": 1000 * i},
                "totalGold": 500 + 400 * m + extra[i],
                "xp": 300 * m,
                "minionsKilled": 7 * m,
                "jungleMinionsKilled": 0,
            }
            for i in range(1, 11)
        }

    def kill(second, victim):
        return {
            "type": "CHAMPION_KILL",
            "timestamp": second * 1000,
            "killerId": 6,
            "victimId": victim,
            "assistingParticipantIds": [7],
            "position": {"x": 5000, "y": 10000},
            "bounty": 300,
        }

    baron = {
        "type": "ELITE_MONSTER_KILL",
        "timestamp": 1190_000,
        "killerTeamId": 200,
        "monsterType": "BARON_NASHOR",
    }
    events = {20: [kill(1150, 1), kill(1155, 2), kill(1160, 3), baron]}
    return {
        "info": {
            "frames": [
                {"participantFrames": frame(m), "events": events.get(m, [])}
                for m in range(minutes + 1)
            ]
        }
    }


def test_a_game_is_imported_and_shown(server, group):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1, blue=False, won=False)
    bring_in(group_id)
    seen = owner.get(f"{url}/games").json()
    assert (seen["waiting"], seen["confirmed"], seen["needed"]) == (0, 5, 4)
    (g,) = seen["games"]
    assert (g["won"], g["kills"], g["deaths"], g["minutes"]) == (False, 10, 10, 30)
    assert [(p["position"], p["member"]) for p in g["players"]] == [
        ("top", "Kai"),
        ("jungle", "Rin"),
        ("mid", "Sol"),
        ("bot", "Mika"),
        ("support", "Teo"),
    ]


def test_strangers_are_never_named(server, group):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1, ours=[*FIVE[:4], "Random"])
    bring_in(group_id)
    answer = owner.get(f"{url}/games")
    assert answer.json()["games"][0]["players"][4]["member"] is None
    assert "Random" not in answer.text and "puuid" not in answer.text


def test_three_together_is_not_enough(server, group):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1, ours=[*FIVE[:3], "A", "B"])
    bring_in(group_id)
    assert owner.get(f"{url}/games").json()["games"] == []
    assert not any(p.endswith("SG2_1") for p in server["asked"])


def test_opponents_dont_count_as_together(server, group):
    owner, url, group_id = group
    split = game(1, ours=[*FIVE[:3], "A", "B"])
    split["info"]["participants"][-1]["puuid"] = "puuid-Mika"
    server["games"]["SG2_1"] = split
    bring_in(group_id)
    assert owner.get(f"{url}/games").json()["games"] == []


@pytest.mark.parametrize("odd", [{"seconds": 200}, {"lanes": ["TOP", "TOP", "", "", "UTILITY"]}])
def test_remakes_and_unclear_positions_are_skipped_once(server, group, odd):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1, **odd)
    bring_in(group_id)
    asked = len(server["asked"])
    bring_in(group_id)
    assert len(server["asked"]) == asked + 5  # only the five histories
    seen = owner.get(f"{url}/games").json()
    assert (seen["games"], seen["waiting"]) == ([], 0)


def test_stops_when_riot_is_down_and_carries_on_later(server, group, db):
    owner, url, group_id = group
    for i in range(3):
        server["games"][f"SG2_{i}"] = game(i)
    games.check_group(group_id)
    server["status"] = {"SG2_1": 503}
    games.import_waiting()
    seen = owner.get(f"{url}/games").json()
    assert (len(seen["games"]), seen["waiting"], seen["riot_problem"]) == (1, 2, "down")
    server["status"] = {}
    games.import_waiting()
    seen = owner.get(f"{url}/games").json()
    assert (len(seen["games"]), seen["waiting"], seen["riot_problem"]) == (3, 0, None)
    assert db.scalar(select(func.count()).select_from(MatchPlayer)) == 30


def test_a_game_is_fetched_once_for_two_groups(server, group, browser, db):
    owner, _, group_id = group
    server["games"]["SG2_1"] = game(1)
    bring_in(group_id)
    second = owner.post("/api/groups", json={"name": "Again"}).json()["id"]
    url = f"/api/groups/{second}"
    for name in FIVE[1:]:
        link = owner.post(f"{url}/invites", json={}).json()["url"]
        browser(name).post(f"/api/invites/{link.rsplit('/', 1)[1]}/accept")
    bring_in(second)
    assert len(owner.get(f"{url}/games").json()["games"]) == 1
    assert sum(p.endswith("/SG2_1") for p in server["asked"]) == 1


def test_other_groups_see_nothing(server, group, browser):
    _, url, group_id = group
    server["games"]["SG2_1"] = game(1)
    bring_in(group_id)
    other = browser("Other")
    theirs = other.post("/api/groups", json={"name": "Elsewhere"}).json()["id"]
    assert other.get(f"/api/groups/{theirs}/games").json()["games"] == []
    assert other.get(f"{url}/games").status_code == 404


def test_history_is_kept_whole(server, group, db):
    server["games"]["SG2_1"] = game(1)
    bring_in(group[2])
    match = db.scalars(select(Match)).one()
    assert json.loads(gzip.decompress(match.details)) == server["games"]["SG2_1"]
    assert json.loads(gzip.decompress(match.timeline)) == server["timeline"]


def test_ids_from_an_old_key_are_confirmed_again(server, group, db):
    server["status"] = {"puuid-Kai": 400}
    games.check_group(group[2])
    assert db.scalar(select(User.riot_puuid).where(User.name == "Kai")) is None
    assert db.scalar(select(User.riot_puuid).where(User.name == "Rin")) == "puuid-Rin"


def test_the_button_queues_one_check(server, group, db):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1)
    for _ in range(2):
        assert owner.post(f"{url}/games/check").status_code == 202
    assert owner.get(f"{url}/games").json()["checking"] is True
    jobs.run(wait=False)
    jobs.run(wait=False)  # the import that the check asked for
    seen = owner.get(f"{url}/games").json()
    assert (seen["checking"], len(seen["games"])) == (False, 1)
    asked = len(server["asked"])
    owner.post(f"{url}/games/check")  # straight after a check: nothing to do
    jobs.run(wait=False)
    assert len(server["asked"]) == asked
    db.execute(update(Group).values(checked_at=now() - timedelta(hours=1)))
    db.commit()
    owner.post(f"{url}/games/check")
    jobs.run(wait=False)
    assert len(server["asked"]) == asked + 5


def test_requests_are_spaced_out(monkeypatch, server):
    waits = []
    monkeypatch.setattr(client_code, "PACE", timedelta(seconds=2))
    monkeypatch.setattr(client_code.time, "sleep", waits.append)
    for _ in range(3):
        client_code.get("sea", "/x/ids", patience=60, start=0, queue=440)
    assert [round(w) for w in waits] == [0, 2, 4]
    with pytest.raises(client_code.Unanswered):  # somebody waiting for a page won't wait this long
        client_code.get("sea", "/x/ids", patience=3, start=0, queue=440)
    client_code.get("asia", "/x/ids", patience=3, start=0, queue=440)  # counted separately


def test_too_many_requests_makes_everybody_wait(monkeypatch, server):
    waits = []
    monkeypatch.setattr(client_code.time, "sleep", waits.append)
    replies = [httpx.Response(429, headers={"Retry-After": "30"}), httpx.Response(200, json=[1])]
    monkeypatch.setattr(client_code, "transport", httpx.MockTransport(lambda r: replies.pop(0)))
    assert client_code.get("sea", "/x", patience=60, tries=2) == [1]
    assert round(waits[-1]) == 30


def test_a_refused_key_is_reported(server, group):
    owner, url, group_id = group
    server["status"] = {"/ids": 403}
    games.check_group(group_id)
    assert owner.get(f"{url}/games").json()["riot_problem"] == "refused"


def test_friends_who_havent_signed_in_count(server, group, db):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1, ours=[*FIVE[:3], "Wren", "Zed"])
    for name in ("Wren", "Zed"):
        db.add(user := User(name=name, riot_name=name, riot_tag="SG2", held_by=group_id))
        user.riot_puuid = f"puuid-{name}"
        db.flush()
        db.add(Membership(group_id=group_id, user_id=user.id, role="player"))
    db.commit()
    bring_in(group_id)
    (g,) = owner.get(f"{url}/games").json()["games"]
    assert [p["member"] for p in g["players"]] == [*FIVE[:3], "Wren", "Zed"]


def test_the_review_of_a_game(server, group):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1, won=False)
    bring_in(group_id)
    assert owner.get(f"{url}/games").json()["games"][0]["reviewed"] is True
    seen = owner.get(f"{url}/games/SG2_1").json()
    assert seen["won"] is False and len(seen["chance"]) == 31
    worst = seen["swings"][seen["watch"]]
    assert worst["title"] == "Lost Baron" and "died" in worst["story"]
    assert [(p["position"], p["member"]) for p in seen["players"]][0] == ("top", "Kai")
    assert len(seen["replay"]["at"]) == 31 and len(seen["replay"]["kills"]) == 3


def test_a_review_names_and_advises_only_the_group(server, group):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1, ours=[*FIVE[:4], "Random"], won=False)
    bring_in(group_id)
    answer = owner.get(f"{url}/games/SG2_1")
    stranger = answer.json()["players"][4]
    assert (stranger["member"], stranger["work"], stranger["good"]) == (None, [], [])
    assert not any(x in answer.text for x in ("Random", "puuid", "foe", "person"))


def test_reviews_stay_inside_the_group(server, group, browser):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1)
    bring_in(group_id)
    other = browser("Other")
    theirs = f"/api/groups/{other.post('/api/groups', json={'name': 'E'}).json()['id']}"
    assert other.get(f"{theirs}/games/SG2_1").status_code == 404
    assert other.get(f"{url}/games/SG2_1").status_code == 404
    assert other.get(f"{url}/trends").status_code == 404
    assert other.get(f"{theirs}/trends").json()["games"] == 0


def test_a_strange_timeline_loses_only_the_review(server, group):
    owner, url, group_id = group
    server["timeline"] = {"info": {"frames": [{"oops": 1}]}}
    server["games"]["SG2_1"] = game(1)
    bring_in(group_id)
    (g,) = owner.get(f"{url}/games").json()["games"]
    assert g["reviewed"] is False
    assert owner.get(f"{url}/games/SG2_1").status_code == 404


def test_old_games_are_worked_out_again_without_riot(server, group, db):
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1)
    bring_in(group_id)
    db.execute(update(Match).values(facts=None, facts_version=0))
    db.commit()
    asked = len(server["asked"])
    games.refresh_facts()
    assert owner.get(f"{url}/games/SG2_1").status_code == 200
    assert len(server["asked"]) == asked


def test_trends_wait_for_ten_games(server, group):
    owner, url, group_id = group
    for i in range(9):
        server["games"][f"SG2_{i}"] = game(i, won=i % 2 == 0)
    bring_in(group_id)
    few = owner.get(f"{url}/trends").json()
    assert (few["games"], few["needed"], "habits" in few) == (9, 10, False)
    server["games"]["SG2_9"] = game(9, won=False)
    bring_in(group_id)
    seen = owner.get(f"{url}/trends").json()
    assert (seen["games"], seen["wins"]) == (10, 5)
    assert sum(x["count"] for x in seen["losses"]) == 5
    assert {p["member"] for p in seen["players"]} == set(FIVE)
    assert "puuid" not in owner.get(f"{url}/trends").text
