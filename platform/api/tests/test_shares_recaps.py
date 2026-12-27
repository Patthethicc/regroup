from datetime import timedelta

import httpx
import pytest
from sqlalchemy import select, update

from synergy import jobs, recaps
from synergy.models import Recap, Share, now
from tests.test_games import FIVE, bring_in, game, group, server  # noqa: F401

HOOK = "https://discord.com/api/webhooks/123/abc-DEF_1"


@pytest.fixture
def shared(server, group):  # noqa: F811
    client, url, group_id = group
    server["games"] = {"SG2_1": game(1)}
    bring_in(group_id)

    def make(who=client, **body):
        return who.post(f"{url}/games/SG2_1/shares", json=body)

    return client, url, make


def test_a_link_shows_one_review_to_anybody(shared, browser, db):
    client, url, make = shared
    client.post(f"{url}/games/SG2_1/notes", json={"text": "Secret plan", "minute": 3})
    made = make().json()
    token = made["url"].rsplit("/", 1)[1]
    assert token not in str([s.token_hash for s in db.scalars(select(Share))])
    stranger = browser()
    page = stranger.get(f"/api/shared/{token}")
    assert page.status_code == 200 and page.json()["id"] == "SG2_1"
    seats = ["Top", "Jungle", "Mid", "Bot", "Support"]
    assert [p["member"] for p in page.json()["players"]] == seats
    # Not who we are, what the coach wrote, or which group it was.
    for private in [*FIVE, "Secret", "puuid", "foe", url.rsplit("/", 1)[1]]:
        assert private not in page.text, private
    assert client.get(f"{url}/shares").json()[0]["url"] is None  # shown once


def test_names_are_only_shared_on_request(shared, browser):
    _, _, make = shared
    page = browser().get(f"/api/shared/{make(names=True).json()['url'].rsplit('/', 1)[1]}").json()
    assert [p["member"] for p in page["players"]] == FIVE


def test_links_stop_working(shared, browser, db):
    client, url, make = shared
    first, second = make().json(), make(days=1).json()
    opens = [f"/api/shared/{m['url'].rsplit('/', 1)[1]}" for m in (first, second)]
    nia = browser("Nia")
    assert nia.delete(f"{url}/shares/{first['id']}").status_code == 403
    assert client.delete(f"{url}/shares/{first['id']}").status_code == 204
    assert browser().get(opens[0]).status_code == 404
    db.execute(update(Share).values(expires_at=now() - timedelta(seconds=1)))
    db.commit()
    assert browser().get(opens[1]).status_code == 404
    assert client.get(f"{url}/shares").json() == []
    jobs.remove_expired(0)
    assert db.scalar(select(Share)) is None


def test_only_your_own_games_can_be_shared(shared, browser):
    client, _, _ = shared
    other = client.post("/api/groups", json={"name": "Other"}).json()["id"]
    assert client.post(f"/api/groups/{other}/games/SG2_1/shares", json={}).status_code == 404


@pytest.fixture
def discord(monkeypatch):
    state = {"status": 200, "sent": []}

    def answer(request):
        if request.method == "POST":
            state["sent"].append(request.content.decode())
        return httpx.Response(state["status"], json={"name": "recaps"})

    monkeypatch.setattr(recaps, "transport", httpx.MockTransport(answer))
    return state


def test_the_webhook_is_checked_and_never_shown(group, discord, browser):  # noqa: F811
    client, url, _ = group
    for bad in (
        "https://example.com/api/webhooks/123/abc",
        "https://discord.com.example.com/api/webhooks/123/abc",
        "http://discord.com/api/webhooks/123/abc",
        HOOK + "/../../users",
        HOOK + "?wait=true",
    ):
        assert client.put(f"{url}/recaps", json={"url": bad}).status_code == 422, bad
    discord["status"] = 404
    assert client.put(f"{url}/recaps", json={"url": HOOK}).status_code == 422
    discord["status"] = 200
    made = client.put(f"{url}/recaps", json={"url": HOOK})
    assert made.json() == {"on": True, "channel": "recaps", "problem": None}
    assert "abc-DEF" not in client.get(f"{url}/recaps").text
    assert browser("Nia").get(f"{url}/recaps").status_code == 403
    assert discord["sent"] == []  # switching it on posts nothing
    client.delete(f"{url}/recaps")
    assert client.get(f"{url}/recaps").json()["on"] is False


def played(server, numbers, start):  # noqa: F811
    for i in numbers:
        found = game(i)
        found["info"]["gameCreation"] = int((start + timedelta(minutes=40 * i)).timestamp() * 1000)
        server["games"][f"SG2_{i}"] = found


def test_one_recap_for_each_session(server, group, discord, db):  # noqa: F811
    client, url, group_id = group
    played(server, range(1, 13), now() - timedelta(days=9))
    bring_in(group_id)
    client.put(f"{url}/recaps", json={"url": HOOK})
    recaps.send_all()
    assert discord["sent"] == []  # sessions from before it was switched on
    played(server, range(13, 16), now() - timedelta(days=1, hours=9))
    bring_in(group_id)
    recaps.send_all()
    recaps.send_all()
    assert len(discord["sent"]) == 1
    assert "**Friends: 3 won, 0 lost**" in discord["sent"][0]
    assert '"parse":[]' in discord["sent"][0].replace(" ", "")
    # Still playing: the last game ended less than three hours ago.
    played(server, [16], now() - timedelta(hours=1, minutes=640))
    bring_in(group_id)
    recaps.send_all()
    assert len(discord["sent"]) == 1


def test_a_deleted_webhook_stops_the_recaps(server, group, discord, db):  # noqa: F811
    client, url, group_id = group
    played(server, range(1, 13), now() - timedelta(days=2))
    client.put(f"{url}/recaps", json={"url": HOOK})
    db.execute(update(Recap).values(done_until=now() - timedelta(days=9)))
    db.commit()
    bring_in(group_id)
    discord["status"] = 404
    recaps.send_all()
    assert client.get(f"{url}/recaps").json()["problem"] == "refused"
    recaps.send_all()
    assert len(discord["sent"]) == 1


def test_names_cant_format_the_message():
    assert recaps.safe("**@everyone** [x](http://a)") == (r"\*\*\@everyone\*\* \[x\]\(http\://a\)")
