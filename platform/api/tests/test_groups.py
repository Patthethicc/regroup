import uuid
from datetime import timedelta

import pytest
from sqlalchemy import update

from synergy.models import Invite, now


@pytest.fixture
def group(browser):
    owner = browser("Owner")
    return owner, owner.post("/api/groups", json={"name": "  Five  "}).json()["id"]


def invite(owner, group_id, role="player"):
    answer = owner.post(f"/api/groups/{group_id}/invites", json={"role": role})
    return answer.json()["url"].rsplit("/", 1)[1]


def test_create_and_list(group):
    owner, group_id = group
    assert owner.get("/api/groups").json() == [{"id": group_id, "name": "Five", "role": "owner"}]


def test_name_is_required(group):
    assert group[0].post("/api/groups", json={"name": "   "}).status_code == 422


def test_teams_are_kept_apart(browser, group):
    _, group_id = group
    other = browser("Other")
    other.post("/api/groups", json={"name": "Second"})
    assert [t["name"] for t in other.get("/api/groups").json()] == ["Second"]
    hidden = other.get(f"/api/groups/{group_id}/members")
    missing = other.get(f"/api/groups/{uuid.uuid4()}/members")
    assert hidden.status_code == missing.status_code == 404
    assert hidden.json() == missing.json()
    assert other.post(f"/api/groups/{group_id}/invites", json={}).status_code == 404


def test_every_group_route_checks_membership(browser, group):
    """Fails when somebody adds a route under a group and forgets the check."""
    _, group_id = group
    stranger, nobody = browser("Stranger"), browser()
    paths = stranger.get("/api/openapi.json").json()["paths"]
    found = [(m, p) for p, ms in paths.items() if "{group_id}" in p for m in ms]
    assert found
    for method, path in found:
        url = path.replace("{group_id}", group_id)
        assert stranger.request(method, url, json={}).status_code == 404, (method, path)
        assert nobody.request(method, url, json={}).status_code == 401, (method, path)


def test_invite_works_once(browser, group):
    owner, group_id = group
    token = invite(owner, group_id, "coach")
    ana, ben = browser("Ana"), browser("Ben")
    assert ana.post(f"/api/invites/{token}/accept").json()["role"] == "coach"
    assert ben.post(f"/api/invites/{token}/accept").status_code == 404
    members = owner.get(f"/api/groups/{group_id}/members").json()
    assert [(m["name"], m["role"]) for m in members] == [("Ana", "coach"), ("Owner", "owner")]


def test_owner_opening_the_link_changes_nothing(browser, group):
    owner, group_id = group
    token = invite(owner, group_id, "viewer")
    assert owner.post(f"/api/invites/{token}/accept").json()["role"] == "owner"
    assert browser("Ana").post(f"/api/invites/{token}/accept").status_code == 200


def test_old_invite_is_refused(browser, group, db):
    owner, group_id = group
    token = invite(owner, group_id)
    db.execute(update(Invite).values(expires_at=now() - timedelta(seconds=1)))
    db.commit()
    assert browser("Ana").post(f"/api/invites/{token}/accept").status_code == 404


@pytest.mark.parametrize("role", ["viewer", "player", "coach"])
def test_only_owners_invite(browser, group, role):
    owner, group_id = group
    client = browser("Ana")
    client.post(f"/api/invites/{invite(owner, group_id, role)}/accept")
    assert client.post(f"/api/groups/{group_id}/invites", json={}).status_code == 403
