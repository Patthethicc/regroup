import pytest
from sqlalchemy import func, select

from synergy import people
from synergy.models import Group, Membership, User


def add(client, url, riot_id):
    return client.post(f"{url}/members", json={"riot_id": riot_id})


def members(client, url):
    return {m["riot_id"]: m for m in client.get(f"{url}/members").json() if m["riot_id"]}


def invite(owner, url, client, role="player"):
    link = owner.post(f"{url}/invites", json={"role": role}).json()["url"]
    return client.post(f"/api/invites/{link.rsplit('/', 1)[1]}/accept")


@pytest.fixture
def group(browser, riot):
    owner = browser("Pat")
    return owner, f"/api/groups/{owner.post('/api/groups', json={'name': 'B'}).json()['id']}"


def test_a_friend_can_be_added_before_they_sign_in(group):
    owner, url = group
    assert add(owner, url, "two word#tag").status_code == 201
    friend = members(owner, url)["TWO WORD#TAG"]
    assert (friend["joined"], friend["riot_checked"], friend["role"]) == (False, True, "player")
    assert add(owner, url, "Two Word#TAG").status_code == 409


def test_typing_the_same_riot_id_links_it_to_their_discord(group, browser):
    owner, url = group
    add(owner, url, "two word#tag")
    friend = members(owner, url)["TWO WORD#TAG"]
    team = owner.post(f"{url}/teams", json={"name": "Main"}).json()["id"]
    owner.put(f"{url}/teams/{team}/places/mid", json={"member_id": friend["id"]})

    ren = browser("Ren")
    invite(owner, url, ren, "coach")
    ren.put("/api/me/riot-id", json={"riot_id": "Two Word#tag"})

    linked = members(owner, url)["TWO WORD#TAG"]
    assert (linked["name"], linked["joined"], linked["role"]) == ("Ren", True, "coach")
    assert len(owner.get(f"{url}/members").json()) == 2
    assert owner.get(f"{url}/teams").json()[0]["places"] == {"mid": linked["id"]}


def test_links_on_joining_when_the_riot_id_came_first(group, browser):
    owner, url = group
    ren = browser("Ren")
    ren.put("/api/me/riot-id", json={"riot_id": "Maple#1234"})
    assert add(owner, url, "Maple#1234").status_code == 201  # doesn't say Ren exists
    invite(owner, url, ren)
    assert members(owner, url)["MAPLE#1234"]["name"] == "Ren"
    assert len(owner.get(f"{url}/members").json()) == 2


def test_a_riot_id_never_opens_a_group(group, browser):
    """Anybody can type any Riot ID, so it mustn't let them in."""
    owner, url = group
    add(owner, url, "Maple#1234")
    stranger = browser("Stranger")
    assert stranger.put("/api/me/riot-id", json={"riot_id": "Maple#1234"}).status_code == 200
    assert stranger.get(f"{url}/members").status_code == 404
    assert members(owner, url)["MAPLE#1234"]["joined"] is False


def test_already_in_the_team_keeps_one_place(group, browser):
    owner, url = group
    add(owner, url, "Maple#1234")
    kept = members(owner, url)["MAPLE#1234"]["id"]
    ren = browser("Ren")
    invite(owner, url, ren)
    ren.put("/api/me/riot-id", json={"riot_id": "Other#SG2"})
    me = members(owner, url)["OTHER#SG2"]["id"]
    team = owner.post(f"{url}/teams", json={"name": "Main"}).json()["id"]
    owner.put(f"{url}/teams/{team}/places/mid", json={"member_id": kept})
    owner.put(f"{url}/teams/{team}/places/top", json={"member_id": me})
    assert ren.put("/api/me/riot-id", json={"riot_id": "Maple#1234"}).status_code == 200
    assert owner.get(f"{url}/teams").json()[0]["places"] == {"top": me}


def test_who_may_add_and_remove(group, browser):
    owner, url = group
    player = browser("Player")
    invite(owner, url, player)
    assert add(player, url, "Maple#1234").status_code == 403
    add(owner, url, "Maple#1234")
    kept = members(owner, url)["MAPLE#1234"]["id"]
    assert player.delete(f"{url}/members/{kept}").status_code == 403
    other = browser("Other")
    theirs = other.post("/api/groups", json={"name": "O"}).json()["id"]
    assert other.delete(f"/api/groups/{theirs}/members/{kept}").status_code == 404
    assert owner.delete(f"{url}/members/{kept}").status_code == 204
    assert members(owner, url) == {}


def test_kept_while_riot_is_down_but_not_when_unknown(group, riot):
    owner, url = group
    riot["status"] = 503
    assert add(owner, url, "Maple#1234").status_code == 201
    riot["status"] = 404
    assert add(owner, url, "Nobody#1234").status_code == 422
    assert add(owner, url, "nonsense").status_code == 422


def test_the_starting_group_is_made_once(browser, settings, db):
    settings("starting_group", "Fives")
    settings("starting_riot_ids", "two word#tag, Maple#1234,maple#1234")
    settings("admin_discord_ids", "1000")
    people.add_starting_group()
    people.add_starting_group()
    assert db.scalar(select(func.count()).select_from(Group)) == 1
    owner = db.scalars(select(User).join(Membership).where(Membership.role == "owner")).one()
    assert owner.discord_id == "1000"
    held = db.scalars(select(User.riot_name).where(User.held_by.is_not(None))).all()
    assert sorted(held) == ["Maple", "two word"]


def test_no_starting_group_when_there_are_groups(group, settings, db):
    settings("starting_group", "Fives")
    settings("admin_discord_ids", "1000")
    people.add_starting_group()
    assert db.scalars(select(Group.name)).all() == ["B"]
