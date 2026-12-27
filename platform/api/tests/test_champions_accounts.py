"""Champion pages, ranked comparisons, other Riot accounts, and people's own data."""

import pytest
from sqlalchemy import func, select

from synergy import accounts, collect, jobs, limits, reviews
from synergy.analysis.champions import banned, usual
from synergy.games import confirmed, pack
from synergy.models import (
    DraftTables,
    Group,
    Match,
    Membership,
    Plan,
    RiotAccount,
    User,
)
from tests.test_games import FIVE, bring_in, game, group, server  # noqa: F401
from tests.test_live import site  # noqa: F401


@pytest.fixture(autouse=True)
def fresh():
    limits.seen.clear()
    reviews.seen.clear()


def test_a_group_writes_its_own_plans(site, group, browser):  # noqa: F811
    client, url, gid = group
    at = f"{url}/champions"
    assert client.get(at).json()["plans"] == []
    made = client.put(f"{at}/Ahri/plans/2", json={"text": " Roam after six. "}).json()
    assert made["text"] == "Roam after six." and made["author"] == "Kai"
    client.put(f"{at}/Ahri/plans/2", json={"text": "Stay in lane."})
    assert [p["text"] for p in client.get(at).json()["plans"]] == ["Stay in lane."]
    assert client.put(f"{at}/Nobody/plans/2", json={"text": "x"}).status_code == 422
    assert client.put(f"{at}/Ahri/plans/5", json={"text": "x"}).status_code == 422
    assert client.put(f"{at}/Ahri/plans/2", json={"text": "x" * 1001}).status_code == 422
    assert browser("Stranger").get(at).status_code == 404
    client.put(f"{at}/Ahri/plans/2", json={"text": ""})
    assert client.get(at).json()["plans"] == []


def test_a_champion_page_shows_records_with_and_against(site, server, group, db):  # noqa: F811
    client, url, gid = group
    for n, won in ((1, True), (2, True), (3, False)):
        g = game(n, won=won)
        for p in g["info"]["participants"]:
            p["championName"] = "Zed" if p["puuid"] == "puuid-foe2" else "Jax"
            if p["puuid"] == "puuid-Sol":
                p["championName"] = "Ahri"
        server["games"][f"SG2_{n}"] = g
    bring_in(gid)
    sol = db.scalar(select(User.id).where(User.name == "Sol"))
    ahri = client.get(f"{url}/champions/Ahri").json()
    assert ahri["sheet"]["name"] == "Ahri" and ahri["against"] == {"games": 0, "wins": 0}
    assert list(ahri["played"]) == [str(sol)]
    assert (ahri["played"][str(sol)][0]["games"], ahri["played"][str(sol)][0]["wins"]) == (3, 2)
    assert client.get(f"{url}/champions/Zed").json()["against"] == {"games": 3, "wins": 2}


def test_most_banned_in_ranked_and_by_us(site, server, group, db):  # noqa: F811
    client, url, gid = group
    g = game(1)
    g["info"]["teams"] = [
        {"teamId": 100, "bans": [{"championId": 0}, {"championId": -1}]},
        {"teamId": 200, "bans": [{"championId": 1}]},
    ]
    server["games"]["SG2_1"] = g
    bring_in(gid)
    db.add(DraftTables(id=1, games=1, data=pack({"rows": [], "banned": [["Jax", 50.0]]})))
    db.commit()
    found = client.get(f"{url}/champions/bans").json()
    assert found == {"ranked": [["Jax", 50.0]], "ours": [["Ahri", 1]], "games": 1}


def test_banned_counts_games_not_bans():
    assert banned([[1, 1, 2], [1, -1]], {1: "Ahri", 2: "Zed"}) == [("Ahri", 100.0), ("Zed", 50.0)]


def test_usual_numbers_come_from_the_same_role():
    # Tops have 60 to 259 CS in ten minutes, everybody else 100.
    def ten(top):
        return [
            ["X", 0, 0, 0, None, [], [1, 1, 1, top if s % 5 == 0 else 100, 9000, 10]]
            for s in range(10)
        ]

    made = usual([(600, ten(60 + n)) for n in range(200)] + [(600, [["Old", 0, 0, 0]] * 10)])
    assert made["0"]["players"] == 400
    assert made["0"]["cs"][0] == 6.0 and made["0"]["cs"][-1] == 25.9
    assert made["1"]["cs"][10] == 10.0
    assert made["1"]["part"][10] == 0.4  # a kill and an assist of five
    assert usual([(600, ten(60))] * 50) == {}  # too few


def test_a_review_compares_with_ranked_players(site, server, group, db):  # noqa: F811
    client, url, gid = group
    g = game(1, seconds=1800)
    for p in g["info"]["participants"]:
        if p["puuid"] == "puuid-Kai":
            p.update(championName="Ahri", item0=1, item1=3)
    server["games"]["SG2_1"] = g
    bring_in(gid)
    steps = [x / 2 for x in range(21)]  # 0 to 10
    flat = {m: steps for m in ("cs", "gold", "vision", "part", "deaths", "farm")}
    builds = {"Ahri|0": {"games": 40, "runes": [], "items": [["Sword", 30], ["Bow", 20]]}}
    data = {"rows": [], "usual": {"0": flat, "4": flat}, "builds": builds}
    db.add(DraftTables(id=1, games=1, data=pack(data)))
    db.commit()
    players = client.get(f"{url}/games/SG2_1").json()["players"]
    kai = {r["label"]: r for r in players[0]["ranked"]}
    # 110 CS in 30 minutes is 3.67 of 10. A death in 30 minutes is better than 97%.
    assert kai["CS a minute"] == {
        "label": "CS a minute",
        "you": "3.7",
        "usual": "5.0",
        "better": 37,
    }
    assert kai["Deaths in 10 minutes"]["better"] == 97
    assert kai["Share of the team's CS"]["better"] is None
    assert "CS a minute" not in {r["label"] for r in players[4]["ranked"]}
    assert players[1]["ranked"] == []
    assert players[0]["items"] == [{"name": "Sword", "often": 75}]  # the potion isn't an item
    assert players[0]["usual_items"] == ["Bow"]


def test_what_is_kept_of_a_ranked_game():
    kept = collect.shrink(game(1))
    assert kept["seconds"] == 1800 and kept["bans"] == []
    assert kept["picks"][0][6] == [2, 1, 3, 110, 9000, 20]
    assert "puuid" not in str(kept)


# Other Riot accounts


def test_games_on_another_account_count(riot, group, browser, db):  # noqa: F811
    client, url, gid = group
    me = client.post("/api/me/accounts", json={"riot_id": "Smurf#two"}).json()
    assert [a["riot_id"] for a in me["accounts"]] == ["SMURF#TWO"] and me["accounts"][0]["checked"]
    people = confirmed(db, gid)
    assert people["puuid-SMURF"].name == "Kai" and people["puuid-Kai"].name == "Kai"
    assert client.get(f"{url}/games").json()["confirmed"] == 5  # people, not accounts
    again = client.post("/api/me/accounts", json={"riot_id": "smurf#TWO"})
    assert again.status_code == 409
    other = browser("Rin")
    assert other.post("/api/me/accounts", json={"riot_id": "Smurf#two"}).status_code == 409
    assert other.put("/api/me/riot-id", json={"riot_id": "Smurf#two"}).status_code == 409
    gone = me["accounts"][0]["id"]
    assert other.delete(f"/api/me/accounts/{gone}").status_code == 404
    assert client.delete(f"/api/me/accounts/{gone}").status_code == 204
    assert client.get("/api/me").json()["accounts"] == []


def test_an_unconfirmed_account_is_checked_later(riot, group, db):  # noqa: F811
    client, _, _ = group
    riot["status"] = 500
    made = client.post("/api/me/accounts", json={"riot_id": "Smurf#two"}).json()
    assert made["accounts"][0]["checked"] is False
    riot["status"] = 200
    jobs.check_riot_ids(0)
    assert db.scalar(select(RiotAccount.puuid)) == "puuid-SMURF"


def test_a_place_kept_for_another_account_is_claimed(riot, group, db):  # noqa: F811
    client, url, gid = group
    assert client.post(f"{url}/members", json={"riot_id": "Smurf#two"}).status_code == 201
    before = db.scalar(select(func.count()).select_from(Membership))
    client.post("/api/me/accounts", json={"riot_id": "Smurf#two"})
    db.rollback()
    assert db.scalar(select(func.count()).select_from(Membership)) == before - 1
    assert client.post(f"{url}/members", json={"riot_id": "Smurf#two"}).status_code == 409


# Members and suggestions


def test_frequent_team_mates_are_suggested(server, group, browser, db):  # noqa: F811
    client, url, gid = group
    for n in range(1, 6):
        g = game(n, ours=[*FIVE[:4], "Lux"])
        for p in g["info"]["participants"]:
            p.update(riotIdGameName=p["puuid"][6:] or "x", riotIdTagline="SEA")
        server["games"][f"SG2_{n}"] = g
    bring_in(gid)
    # Opponents met five times aren't friends.
    assert client.get(f"{url}/members/suggestions").json() == [{"riot_id": "Lux#SEA", "games": 5}]


def people(client, url):
    return {m["name"]: m for m in client.get(f"{url}/members").json()}


def join(client, url, friend, role="player"):
    token = client.post(f"{url}/invites", json={"role": role}).json()["url"].rsplit("/", 1)[1]
    assert friend.post(f"/api/invites/{token}/accept", json={}).status_code == 200


def test_leaving_and_being_removed(group, browser, db):  # noqa: F811
    owner, url, _ = group
    coach, player = browser("Coach"), browser("Newbie")
    join(owner, url, coach, "coach")
    join(owner, url, player)
    ids = {n: m["id"] for n, m in people(owner, url).items()}
    assert player.delete(f"{url}/members/{ids['Coach']}").status_code == 403
    assert coach.delete(f"{url}/members/{ids['Newbie']}").status_code == 403
    assert coach.delete(f"{url}/members/{ids['Kai']}").status_code == 403
    assert owner.delete(f"{url}/members/{ids['Newbie']}").status_code == 204
    assert player.get(f"{url}/members").status_code == 404
    # The owner leaves, so the coach takes over.
    assert owner.delete(f"{url}/members/{ids['Kai']}").status_code == 204
    assert people(coach, url)["Coach"]["role"] == "owner"


# Your data


def test_you_can_take_your_data_along(site, server, group, browser):  # noqa: F811
    client, url, gid = group
    server["games"]["SG2_1"] = game(1)
    bring_in(gid)
    client.put(f"{url}/champions/Ahri/plans/2", json={"text": "Mine"})
    answer = client.get("/api/me/export")
    assert "attachment" in answer.headers["content-disposition"]
    data = answer.json()
    assert data["you"]["name"] == "Kai" and data["plans"][0]["text"] == "Mine"
    assert [g["game"] for g in data["flex_games"]] == ["SG2_1"]
    assert "Rin" not in answer.text and "puuid-Rin" not in answer.text
    assert browser().get("/api/me/export").status_code == 401


def test_deleting_an_account(site, server, group, browser, db):  # noqa: F811
    client, url, gid = group
    server["games"]["SG2_1"] = game(1)
    bring_in(gid)
    client.put(f"{url}/champions/Ahri/plans/2", json={"text": "Mine"})
    coach = browser("Coach")
    join(client, url, coach, "coach")
    assert client.delete("/api/me").status_code == 204
    assert client.get("/api/me").status_code == 401
    db.rollback()
    assert not db.scalar(select(User).where(User.name == "Kai"))
    assert people(coach, url)["Coach"]["role"] == "owner"
    plan = db.scalar(select(Plan))
    assert plan.text == "Mine" and plan.author_id is None
    for name in [*FIVE[1:], "Nia"]:
        assert browser(name).delete("/api/me").status_code == 204
    # The last person who has signed in goes, so the group and its games go too.
    assert coach.delete("/api/me").status_code == 204
    accounts.remove_unused_games(db)
    db.commit()
    for table in (Group, Match):
        assert db.scalar(select(func.count()).select_from(table)) == 0


def test_open_pages_are_limited(browser, monkeypatch):
    monkeypatch.setattr(limits, "MOST", 3)
    client = browser()
    answers = [client.get("/api/shared/nothing").status_code for _ in range(4)]
    assert answers == [404, 404, 404, 429]
    assert client.get("/api/health").status_code == 200


def test_visitors_are_told_apart_by_the_address_the_web_server_gives(
    browser, monkeypatch, settings
):
    monkeypatch.setattr(limits, "MOST", 1)
    settings("environment", "production")
    ask = browser()

    def visit(**headers) -> int:
        return ask.get("/api/auth/options", headers=headers).status_code

    assert visit(**{"X-Real-IP": "203.0.113.1"}) == 200
    assert visit(**{"X-Real-IP": "203.0.113.2"}) == 200  # somebody else
    # a header of their own doesn't make them a new visitor
    assert visit(**{"X-Real-IP": "203.0.113.1", "CF-Connecting-IP": "6.6.6.6"}) == 429
