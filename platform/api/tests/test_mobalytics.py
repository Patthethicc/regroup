import httpx
import pytest
from pydantic import SecretStr

from synergy import coach, mobalytics
from tests.test_games import group  # noqa: F401
from tests.test_live import chat, site  # noqa: F401


@pytest.fixture
def pretend(monkeypatch, settings):
    settings("mobalytics_key", SecretStr("ours"))
    build = {
        "role": "MID",
        "patch": "16.24",
        "skillMaxOrder": [1, 2, 3],
        "items": [{"type": "Core", "items": [1, 999]}, {"type": "Starter", "items": [3]}],
        "perks": {"IDs": [9, 5005]},
        "stats": {"wins": 520, "matchCount": 1000},
    }
    state = {"asked": [], "status": 200, "build": build}

    def answer(request):
        state["asked"].append(request)
        found = {"data": {"lol": {"champion": {"build": state["build"]}}}}
        return httpx.Response(state["status"], json=found)

    monkeypatch.setattr(mobalytics, "transport", httpx.MockTransport(answer))
    return state


def test_a_build_in_words(pretend):
    facts = {"runes": {"9": "Electrocute"}, "items": {"1": "Sword"}}
    said = mobalytics.told("Ahri", "mid", mobalytics.build("Ahri", 2), facts)
    assert "patch 16.24, 1,000 games, 52.0% won" in said
    assert "Runes, keystone first: Electrocute. Core items: Sword." in said
    assert said.endswith("Level up first to last: Q > W > E.")
    assert pretend["asked"][0].headers["authorization"] == "Bearer ours"
    mobalytics.build("Ahri", 2)
    assert len(pretend["asked"]) == 1  # once a day


@pytest.mark.parametrize(
    "wrong",
    [{"role": "TOP"}, {"stats": {"wins": 9, "matchCount": 10}}, {"perks": None}],
)
def test_odd_builds_are_left_out(pretend, wrong):
    pretend["build"] |= wrong
    assert mobalytics.build("Ahri", 2) is None


def test_stops_after_a_no_and_is_off_without_a_key(pretend, settings):
    pretend["status"] = 403
    assert mobalytics.build("Ahri", 2) is None and mobalytics.build("Zed", 2) is None
    assert len(pretend["asked"]) == 1
    settings("mobalytics_key", SecretStr(""))
    mobalytics.memory.paused = 0
    assert mobalytics.build("Zed", 2) is None and len(pretend["asked"]) == 1


def test_the_chat_uses_it_and_links_it(pretend, chat):  # noqa: F811
    state, ask = chat
    said = ask(question="What runes for Ahri mid?", seats={"Ahri": 2}).json()
    page = "https://mobalytics.gg/lol/champions/ahri/build"
    assert said["sources"] == [{"title": "Ahri mid on Mobalytics", "url": page}]
    assert "Mobalytics' most popular build for Ahri mid" in str(state).replace("\\'", "'")
    pretend["asked"].clear()
    assert ask(question="How do I beat Zed?").json()["sources"] == []
    assert not pretend["asked"]


def test_whose_build(site, db):  # noqa: F811
    from synergy import facts

    c = coach.Coach(facts.current(db), None, None)

    def whose(question, me=None):
        return c.build_wanted(question, "", ["Zed"], me, {"Ahri": 2, "Zed": 2, "Jax": 0})

    assert whose("runes for Jax?") == ("Jax", 0)
    assert whose("what do I buy against Zed?", me="Ahri") == ("Ahri", 2)
    assert whose("what do I buy against Zed?") is None
    assert whose("is the player on their Zed bad, what build?", me="Ahri") is None
