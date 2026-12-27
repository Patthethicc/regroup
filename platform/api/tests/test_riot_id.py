import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import select

from synergy import jobs
from synergy import riot as client_code
from synergy.models import User


def save(client, riot_id):
    return client.put("/api/me/riot-id", json={"riot_id": riot_id})


def test_saved_with_riots_own_spelling(browser, riot):
    client = browser("Kai")
    assert client.get("/api/me").json()["riot_id"] is None
    assert save(client, " kai mori # sg2 ").status_code == 200
    me = client.get("/api/me").json()
    assert (me["riot_id"], me["riot_checked"]) == ("KAI MORI#SG2", True)


@pytest.mark.parametrize(
    "wrong",
    ["", "Kai", "#SG2", "Kai#", "Ka#SG2", "Kai#S", "Kai#TOOLONG", "Kai#S 2", "x" * 17 + "#SG2"],
)
def test_not_a_riot_id(browser, riot, wrong):
    assert save(browser("Kai"), wrong).status_code == 422


def test_other_alphabets(browser, riot):
    assert save(browser("Kai"), "Nguyễn Văn#VN2").status_code == 200
    assert save(browser("Rin"), "สมชาย#ไทย1").status_code == 200


def test_unknown_to_riot(browser, riot):
    riot["status"] = 404
    client = browser("Kai")
    assert save(client, "Nobody#SG2").status_code == 422
    assert client.get("/api/me").json()["riot_id"] is None


@pytest.mark.parametrize("status", [401, 403, 429, 500])
def test_kept_but_not_checked_when_riot_cant_say(browser, riot, status):
    riot["status"] = status
    client = browser("Kai")
    assert save(client, "Kai#SG2").status_code == 200
    assert client.get("/api/me").json()["riot_checked"] is False


def test_no_key_asks_nobody(browser, riot, settings):
    settings("riot_api_key", SecretStr(""))
    client = browser("Kai")
    assert save(client, "Kai#SG2").json()["riot_checked"] is False
    assert riot["asked"] == []


def test_the_name_cant_change_where_we_ask(browser, riot):
    save(browser("Kai"), "a/../b?c#SG2")
    assert riot["asked"] == ["/riot/account/v1/accounts/by-riot-id/a%2F..%2Fb%3Fc/SG2"]


def test_one_riot_id_per_person(browser, riot):
    assert save(browser("Kai"), "Kai#SG2").status_code == 200
    assert save(browser("Kai"), "Kai#SG2").status_code == 200
    assert save(browser("Rin"), "KAI#sg2").status_code == 409


def test_unchecked_ids_are_checked_later(browser, riot, db):
    riot["status"] = 503
    for name in ("Kai", "Rin"):
        save(browser(name), f"{name}#SG2")
    riot["status"] = 200
    jobs.check_riot_ids(0)
    assert all(db.scalars(select(User.riot_puuid)).all())


def test_members_show_discord_name_and_riot_id(browser, riot):
    owner = browser("Kai")
    save(owner, "Kai#SG2")
    group = owner.post("/api/groups", json={"name": "Friends"}).json()["id"]
    (member,) = owner.get(f"/api/groups/{group}/members").json()
    assert (member["name"], member["riot_id"], member["you"]) == ("Kai", "KAI#SG2", True)


def test_lookup_survives_a_dead_line(monkeypatch, settings):
    settings("riot_api_key", SecretStr("k"))

    def dead(request):
        raise httpx.ConnectError("no")

    monkeypatch.setattr(client_code, "transport", httpx.MockTransport(dead))
    with pytest.raises(client_code.Unanswered):
        client_code.find_account("Kai", "SG2")


def test_saving_again_while_riot_is_down_keeps_it_checked(browser, riot):
    client = browser("Kai")
    save(client, "Kai#SG2")
    riot["status"] = 503
    assert save(client, "kai#sg2").json()["riot_checked"] is True
    assert save(client, "Other#SG2").json()["riot_checked"] is False
