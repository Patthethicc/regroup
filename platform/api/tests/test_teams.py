import uuid

import pytest


@pytest.fixture
def group(browser, riot):
    """A group, and a way to bring people into it."""
    owner = browser("Owner")
    group_id = owner.post("/api/groups", json={"name": "Friends"}).json()["id"]
    url = f"/api/groups/{group_id}"

    def join(name, role="player", riot_id=True):
        link = owner.post(f"{url}/invites", json={"role": role}).json()["url"]
        client = browser(name)
        client.post(f"/api/invites/{link.rsplit('/', 1)[1]}/accept")
        if riot_id:
            assert client.put("/api/me/riot-id", json={"riot_id": f"{name}#SEA"}).status_code == 200
        return client

    return owner, url, join


def ids(client, url):
    return {m["name"]: m["id"] for m in client.get(f"{url}/members").json()}


def new_team(client, url, name="Five"):
    return f"{url}/teams/{client.post(f'{url}/teams', json={'name': name}).json()['id']}"


def put(client, team, position, member_id):
    return client.put(f"{team}/places/{position}", json={"member_id": member_id})


def line_up(client, url, team):
    """Position to name, for one team."""
    names = {i: n for n, i in ids(client, url).items()}
    found = next(t for t in client.get(f"{url}/teams").json() if team.endswith(t["id"]))
    return {position: names[i] for position, i in found["places"].items()}


def test_a_group_holds_more_than_five_and_a_team_only_five(group):
    owner, url, join = group
    names = ["Kai", "Rin", "Sol", "Mika", "Teo", "Nia", "Bao"]
    for name in names:
        join(name)
    team, who = new_team(owner, url), ids(owner, url)
    assert len(who) == 8
    for position, name in zip(["top", "jungle", "mid", "bot", "support"], names, strict=False):
        assert put(owner, team, position, who[name]).status_code == 204
    assert put(owner, team, "sixth", who["Nia"]).status_code == 422
    assert put(owner, team, "mid", who["Nia"]).status_code == 204
    assert line_up(owner, url, team) == {
        "top": "Kai",
        "jungle": "Rin",
        "mid": "Nia",
        "bot": "Mika",
        "support": "Teo",
    }


def test_moving_somebody_within_a_team_swaps_the_two(group):
    owner, url, join = group
    join("Kai"), join("Rin")
    team, who = new_team(owner, url), ids(owner, url)
    put(owner, team, "top", who["Kai"])
    put(owner, team, "mid", who["Rin"])
    put(owner, team, "mid", who["Kai"])
    assert line_up(owner, url, team) == {"top": "Rin", "mid": "Kai"}


def test_one_person_can_be_in_two_teams(group):
    owner, url, join = group
    join("Kai")
    first, second, who = new_team(owner, url), new_team(owner, url, "B"), ids(owner, url)
    put(owner, first, "top", who["Kai"])
    put(owner, second, "mid", who["Kai"])
    assert line_up(owner, url, first) == {"top": "Kai"}
    assert line_up(owner, url, second) == {"mid": "Kai"}


def test_a_place_can_be_emptied(group):
    owner, url, join = group
    join("Kai")
    team = new_team(owner, url)
    put(owner, team, "top", ids(owner, url)["Kai"])
    assert put(owner, team, "top", None).status_code == 204
    assert line_up(owner, url, team) == {}


def test_a_team_needs_riot_ids(group):
    owner, url, join = group
    join("Kai", riot_id=False)
    answer = put(owner, new_team(owner, url), "top", ids(owner, url)["Kai"])
    assert answer.status_code == 409
    assert "Riot ID" in answer.json()["detail"]


def test_outsiders_cant_be_placed(browser, group):
    owner, url, _ = group
    other = browser("Other")
    other.put("/api/me/riot-id", json={"riot_id": "Other#SEA"})
    theirs = other.post("/api/groups", json={"name": "Elsewhere"}).json()["id"]
    outsider = ids(other, f"/api/groups/{theirs}")["Other"]
    team = new_team(owner, url)
    assert put(owner, team, "top", outsider).status_code == 404
    assert put(owner, team, "top", str(uuid.uuid4())).status_code == 404


def test_another_groups_team_is_out_of_reach(browser, group):
    owner, url, _ = group
    team = new_team(owner, url)
    other = browser("Other")
    theirs = other.post("/api/groups", json={"name": "Elsewhere"}).json()["id"]
    wrong = f"/api/groups/{theirs}/teams/{team.rsplit('/', 1)[1]}"
    assert put(other, wrong, "top", None).status_code == 404
    assert other.put(wrong, json={"name": "Mine"}).status_code == 404
    assert other.delete(wrong).status_code == 404
    assert [t["name"] for t in owner.get(f"{url}/teams").json()] == ["Five"]


def test_rename_and_remove(group):
    owner, url, _ = group
    team = new_team(owner, url)
    assert owner.put(team, json={"name": "Main"}).json()["name"] == "Main"
    assert owner.delete(team).status_code == 204
    assert owner.get(f"{url}/teams").json() == []


def test_teams_have_a_limit(group):
    owner, url, _ = group
    for i in range(20):
        assert owner.post(f"{url}/teams", json={"name": str(i)}).status_code == 201
    assert owner.post(f"{url}/teams", json={"name": "More"}).status_code == 409


@pytest.mark.parametrize(("role", "allowed"), [("viewer", 0), ("player", 0), ("coach", 1)])
def test_coaches_edit_and_everybody_reads(group, role, allowed):
    owner, url, join = group
    team, client = new_team(owner, url), join("Ana", role)
    assert client.get(f"{url}/teams").status_code == 200
    me = ids(owner, url)["Ana"]
    assert client.post(f"{url}/teams", json={"name": "B"}).status_code == (201 if allowed else 403)
    assert put(client, team, "top", me).status_code == (204 if allowed else 403)
    assert client.put(team, json={"name": "C"}).status_code == (200 if allowed else 403)
    assert client.delete(team).status_code == (204 if allowed else 403)
