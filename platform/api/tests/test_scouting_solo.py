import copy
from datetime import timedelta

import httpx
import pytest
from sqlalchemy import func, select, update

from synergy import riot as client_code
from synergy import scouting, solo
from synergy.models import Match, ScoutReport, SoloGame, User, now
from synergy.routes import scouting as page
from synergy.routes.lineups import compare
from tests.test_games import FIVE, bring_in, game, group, server  # noqa: F401


def recent(number, *args, **more):
    found = game(number, *args, **more)
    found["info"]["gameCreation"] = int(now().timestamp() * 1000) - 3_600_000 * number
    return found


@pytest.fixture
def world(server, monkeypatch, settings):  # noqa: F811
    """The pretend Riot, with accounts, Clash teams and other queues."""
    state = {"games": {}, "clash": {}, "asked": [], "status": 200}

    def answer(request):
        path, query = request.url.path, dict(request.url.params)
        state["asked"].append((path, query))
        if state["status"] != 200:
            return httpx.Response(state["status"], json={})
        last = path.rsplit("/", 1)[1]
        if "/by-riot-id/" in path:
            name = path.split("/")[-2]
            if name == "Nobody":
                return httpx.Response(404, json={})
            return httpx.Response(200, json={"puuid": f"puuid-{name}", "gameName": name})
        if "/accounts/by-puuid/" in path:
            return httpx.Response(200, json={"gameName": last[6:], "tagLine": "SG2"})
        if "/clash/v1/players/" in path:
            return httpx.Response(200, json=[{"teamId": "t1"}] if state["clash"] else [])
        if "/clash/v1/teams/" in path:
            return httpx.Response(200, json=state["clash"])
        if last == "ids":
            if query.get("queue") == "700":
                return httpx.Response(200, json=[])
            who = path.split("/")[-2]
            mine = [
                i
                for i, g in state["games"].items()
                if any(p["puuid"] == who for p in g["info"]["participants"])
            ]
            return httpx.Response(200, json=mine[: int(query["count"])])
        found = state["games"].get(last)
        return httpx.Response(200 if found else 404, json=found)

    monkeypatch.setattr(client_code, "transport", httpx.MockTransport(answer))
    return state


def make(client, url, **body):
    return client.post(f"{url}/scouting", json={"arranged": True, **body})


def run(db):
    scouting.run(db.scalar(select(ScoutReport.id).where(ScoutReport.state == "waiting")))
    db.expire_all()


def test_a_report_says_what_they_play(world, group, db):  # noqa: F811
    client, url, _ = group
    theirs = ["Zed", "Yan", "Xia", "Wen", "Vic"]
    world["games"] = {f"SG2_{i}": recent(i, theirs, won=i < 4) for i in range(1, 7)}
    assert make(client, url, riot_ids=["Zed#AAA", "Yan#BBB"]).status_code == 201
    run(db)
    found = client.get(f"{url}/scouting").json()["reports"][0]
    assert (found["state"], found["name"]) == ("ready", "Zed#AAA and 1 more")
    first, second = found["result"]["players"]
    assert (first["riot_id"], first["seat"], first["games"], first["wins"]) == ("Zed#AAA", 0, 6, 3)
    assert first["champions"] == [["ChampTop", 6, 3]] and first["relies_on"] == ["ChampTop"]
    assert second["seat"] == 1 and found["result"]["together"] == 6
    # Shared games are fetched once.
    assert sum(p.endswith("/SG2_1") for p, _ in world["asked"]) == 1
    # Nobody they met is in there.
    assert "foe" not in str(found) and "puuid" not in str(found)


def test_a_clash_team_is_found_from_one_player(world, group, db):  # noqa: F811
    client, url, _ = group
    world["clash"] = {
        "name": "Owls",
        "players": [
            {"puuid": "puuid-Yan", "position": "FILL"},
            {"puuid": "puuid-Zed", "position": "UTILITY"},
        ],
    }
    make(client, url, riot_ids=["Zed#AAA"], clash=True)
    run(db)
    found = client.get(f"{url}/scouting").json()["reports"][0]
    assert found["name"] == "Owls"
    seats = [(p["riot_id"], p["seat"]) for p in found["result"]["players"]]
    assert seats == [("Zed#SG2", 4), ("Yan#SG2", None)]


@pytest.mark.parametrize(
    ("names", "clash", "status", "said"),
    [
        (["Nobody#AAA"], False, 200, "doesn't know Nobody#AAA"),
        (["Zed#AAA"], True, 200, "no Clash team"),
        (["Zed#AAA"], False, 503, "didn't answer"),
    ],
)
def test_a_report_says_why_it_failed(world, group, db, names, clash, status, said):  # noqa: F811
    client, url, _ = group
    world["status"] = status
    make(client, url, riot_ids=names, clash=clash)
    run(db)
    found = client.get(f"{url}/scouting").json()["reports"][0]
    assert found["state"] == "failed" and said in found["problem"]


def test_scouting_has_limits(world, group, db, monkeypatch, browser):  # noqa: F811
    client, url, _ = group
    refused = client.post(f"{url}/scouting", json={"riot_ids": ["Zed#AAA"], "arranged": False})
    assert refused.status_code == 422  # it has to be an agreed opponent
    assert make(client, url, riot_ids=["Zed#AAA", "zed#aaa"]).status_code == 422
    assert make(client, url, riot_ids=["Zed#AAA", "Yan#BBB"], clash=True).status_code == 422
    made = make(client, url, riot_ids=["Zed#AAA"]).json()
    assert make(client, url, riot_ids=["Yan#BBB"]).status_code == 409  # one at a time
    monkeypatch.setattr(page, "MOST", 1)
    run(db)
    assert make(client, url, riot_ids=["Yan#BBB"]).status_code == 409
    assert browser("Nia").delete(f"{url}/scouting/{made['id']}").status_code == 403
    assert client.delete(f"{url}/scouting/{made['id']}").status_code == 204
    assert client.get(f"{url}/scouting").json()["reports"] == []


def test_a_report_that_hangs_can_be_replaced(world, group, db):  # noqa: F811
    client, url, _ = group
    make(client, url, riot_ids=["Zed#AAA"])
    db.execute(update(ScoutReport).values(created_at=now() - timedelta(hours=1)))
    db.commit()
    assert client.get(f"{url}/scouting").json()["reports"][0]["state"] == "failed"
    assert make(client, url, riot_ids=["Yan#BBB"]).status_code == 201


def test_solo_games_are_read_once_and_follow_the_account(world, group, db):  # noqa: F811
    world["games"] = {"SG2_1": recent(1), "SG2_2": recent(2, seconds=200)}
    solo.collect()
    assert db.scalar(select(func.count()).select_from(SoloGame)) == 10
    kai = db.scalar(select(User).where(User.name == "Kai"))
    row = db.get(SoloGame, (kai.id, "SG2_1"))
    assert (row.seat, row.champion, row.won, row.team_kills) == (0, "ChampTop", True, 10)
    assert db.get(SoloGame, (kai.id, "SG2_2")).seat is None  # a remake
    assert all(q["queue"] == "420" for p, q in world["asked"] if p.endswith("ids"))
    before = len(world["asked"])
    solo.collect()
    assert len(world["asked"]) == before + 5  # only the five lists again
    db.execute(update(User).where(User.name == "Kai").values(riot_puuid="puuid-Other"))
    db.commit()
    solo.collect()
    left = select(func.count()).select_from(SoloGame).where(SoloGame.user_id == kai.id)
    db.rollback()
    assert db.scalar(left) == 0


def test_solo_and_flex_are_compared_in_the_same_role():
    #      seat champion won kills deaths assists cs gold team seconds
    flex = [(2, "Ahri", True, 5, 2, 5, 240, 12000, 20, 1800)] * 6
    there = [(2, "Zed", False, 8, 6, 2, 180, 15000, 20, 1800)] * 5
    odd = [(0, "Ornn", True, 0, 0, 0, 0, 0, 0, 1800)]
    found = compare(flex, there + odd)
    assert (found["seat"], found["flex_games"], found["solo_games"]) == (2, 6, 5)
    assert [(n["flex"], n["solo"]) for n in found["numbers"]] == [
        ("8.0", "6.0"),
        ("2.0", "6.0"),
        ("50%", "50%"),
        ("400", "500"),
    ]
    assert found["champions"] == [("Zed", 5, 0, 0), ("Ornn", 1, 1, 0)]
    few = compare(flex, there[:4])
    assert few["seat"] is None and few["numbers"] == []
    assert compare([], there)["seat"] is None


def test_the_lineup_page_knows_the_group(server, group, db):  # noqa: F811
    client, url, group_id = group
    server["games"] = {f"SG2_{i}": game(i, won=i % 2 == 0) for i in range(1, 4)}
    bring_in(group_id)
    found = client.get(f"{url}/lineups").json()
    assert (found["games"], found["wins"], len(found["pairs"])) == (3, 1, 10)
    ids = {m["name"]: m["id"] for m in client.get(f"{url}/members").json()}
    assert sorted(found["fives"][0]["people"]) == sorted(ids[n] for n in FIVE)
    assert "puuid" not in str(found)
    # A new game changes the answer that was kept.
    server["games"]["SG2_4"] = copy.deepcopy(game(4))
    bring_in(group_id)
    assert client.get(f"{url}/lineups").json()["games"] == 4
    assert db.scalar(select(func.count()).select_from(Match)) == 4
    assert client.get(f"{url}/lineups/solo").json() == []
