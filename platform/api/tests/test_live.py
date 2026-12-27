import json
import threading

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select

from synergy import assistant, assistant_check, facts
from synergy import riot as client_code
from synergy.analysis.champions import builds
from synergy.config import Settings
from synergy.games import pack, unpack
from synergy.main import create_app
from synergy.models import GameFacts, Question
from synergy.routes import live
from tests.test_games import group  # noqa: F401


def champion(name, key):
    spell = {"name": "Spell", "cooldownBurn": "10/9/8", "description": "It <b>hits</b> &amp; runs."}
    passive = {"name": "Passive", "description": "Always on."}
    return {
        "id": name,
        "key": str(key),
        "name": name,
        "tags": ["Mage"],
        "enemytips": ["Dodge."],
        "allytips": ["Hit first."],
    } | {
        "spells": [spell] * 4,
        "passive": passive,
    }


@pytest.fixture
def site(monkeypatch, db):
    """A pretend Data Dragon, read once."""
    state = {"version": "16.24.1", "asked": []}
    item = {"gold": {"total": 3000}, "maps": {"11": True}}
    files = {
        "championFull": {"data": {n: champion(n, i) for i, n in enumerate(["Ahri", "Zed", "Jax"])}},
        "item": {
            "data": {
                "1": {"name": "Sword", **item},
                "2": {"name": "Part", **item, "into": ["1"]},
                "3": {"name": "Potion", **item, "gold": {"total": 50}},
            }
        },
        "runesReforged": [
            {
                "id": 8,
                "name": "Tree",
                "slots": [
                    {
                        "runes": [
                            {
                                "id": 9,
                                "name": "R",
                                "icon": "perk-images/r.png",
                                "shortDesc": "Hits <b>hard</b>.",
                            }
                        ]
                    }
                ],
            }
        ],
    }

    def answer(request):
        state["asked"].append(request.url.path)
        name = request.url.path.rsplit("/", 1)[1].removesuffix(".json")
        return httpx.Response(200, json=[state["version"]] if name == "versions" else files[name])

    monkeypatch.setattr(facts, "transport", httpx.MockTransport(answer))
    facts.refresh()
    return state


def test_facts_are_kept_until_the_next_patch(site, db):
    found = facts.current(db)
    assert found["version"] == "16.24.1" and found["items"] == {"1": "Sword"}
    assert found["runes"] == {"8": "Tree", "9": "R"}
    assert found["champions"]["Ahri"]["spells"][1] == {
        "key": "Q",
        "name": "Spell",
        "cooldown": "10/9/8",
        "text": "It hits & runs.",
    }
    facts.refresh()
    assert len(site["asked"]) == 4
    row = db.get(GameFacts, 1)
    row.checked_at -= 2 * facts.FRESH
    db.commit()
    facts.refresh()
    assert len(site["asked"]) == 5  # the same patch, so only the version was read


def test_facts_kept_by_an_older_version_are_read_again(site, db):
    row = db.get(GameFacts, 1)
    row.data = pack({k: v for k, v in unpack(row.data).items() if k != "shape"})
    db.commit()
    facts.refresh()
    db.expire_all()
    assert facts.current(db)["about"]["R"] == "Hits hard ."


def test_pictures_of_what_an_answer_names(site, db):
    found = facts.current(db)
    base = "https://ddragon.leagueoflegends.com/cdn"
    assert facts.pictured("Ahri takes **R**, then a Sword.", found) == {
        "Ahri": f"{base}/16.24.1/img/champion/Ahri.png",
        "R": f"{base}/img/perk-images/r.png",
        "Sword": f"{base}/16.24.1/img/item/1.png",
    }
    assert facts.pictured("Swordplay and Runes, in small letters: zed", found) == {}
    assert facts.pictured("Ahri", {"version": "16.24.1"}) == {}  # kept before there were any


def test_rune_trees_and_item_prices(site, db):
    found = facts.current(db)
    base = "https://ddragon.leagueoflegends.com/cdn"
    assert facts.shop(found) == {
        "Sword": {"picture": f"{base}/16.24.1/img/item/1.png", "gold": 3000}
    }
    rune = {"name": "R", "picture": f"{base}/img/perk-images/r.png"}
    assert facts.trees(found) == [{"name": "Tree", "picture": None, "rows": [[rune]]}]
    assert facts.trees({"version": "16.24.1"}) == [] == list(facts.shop({"version": "1"}))


def test_the_check_works_right_after_an_update(site, db, monkeypatch):
    def older():
        row = db.get(GameFacts, 1)
        row.data = pack({"champions": {}, "items": {}, "runes": {}})
        db.commit()

    older()
    assert "about" in assistant_check.newest_facts(db)
    db.expire_all()
    older()
    monkeypatch.setattr(facts, "transport", httpx.MockTransport(lambda r: httpx.Response(500)))
    with pytest.raises(SystemExit, match="few minutes"):
        assistant_check.newest_facts(db)


def test_builds_count_finished_items_once():
    ten = [["Ahri", 1, 2, 3, 9, [1, 1, 2]]] + [["Zed", 1, 2, 3]] * 9
    made = builds([("16.24", True, ten)] * 20, {"1": "Sword"}, {"9": "R"})
    assert list(made) == ["Ahri|0"]
    ahri = made["Ahri|0"]
    assert (ahri["games"], ahri["runes"], ahri["items"]) == (20, [("R", 20)], [("Sword", 20)])
    assert ahri["pages"] == [] and ahri["into"] == {}


def test_builds_name_what_people_change_for_the_enemies():
    runes = {str(i): f"R{i}" for i in range(1, 9)}
    page = [1, 3, 4, 5, 6, 7, 5008, 5008, 5001]

    def game(foe, main, item, magic):
        ahri = ["Ahri", 1, 2, 3, main, [item], [], [main, *page[1:]]]
        ours = [["Garen", 9, 0, 0]] * 2 + [ahri] + [["Lux", 0, 9, 0]] * 2
        theirs = [["Zed", 10 - magic, magic, 0]] * 5
        theirs[2] = [foe, 10 - magic, magic, 0]
        return ("16.24", True, ours + theirs)

    # Into Syndra people swap to rune 2 and buy item 2, which stops her magic damage.
    games = [game("Yasuo", 1, 1, 1)] * 100 + [game("Syndra", 2, 2, 9)] * 50
    ahri = builds(games, {"1": "Sword", "2": "Cloak"}, runes)["Ahri|2"]
    assert ahri["into"]["Syndra"] == ["R2", 81, 33, 50]  # steadied with 20 usual games
    assert ahri["into"]["Yasuo"][0] == "R1"
    assert ahri["versus"]["magic"] == [["Cloak", 100, 33]]
    assert ahri["versus"]["physical"] == [["Sword", 100, 67]]
    names = ["R1", "R3", "R4", "R5", "R6", "R7", "Adaptive force", "Adaptive force"]
    assert ahri["pages"][0] == [[*names, "Health scaling"], 100]


def test_finding_your_game_names_no_players(site, group, monkeypatch, settings, db):  # noqa: F811
    client, url, _ = group
    people = [
        {"puuid": "puuid-Kai", "championId": 0, "teamId": 200, "riotId": "Kai#SG2"},
        {"puuid": "puuid-x", "championId": 1, "teamId": 100, "riotId": "Hidden#1"},
        {"puuid": None, "championId": 2, "teamId": 200},
    ]
    state = {"answer": httpx.Response(200, json={"participants": people}), "asked": []}

    def answer(request):
        state["asked"].append(request.url.path)
        return state["answer"]

    settings("riot_api_key", SecretStr("test-key"))
    monkeypatch.setattr(client_code, "transport", httpx.MockTransport(answer))
    assert client.post(f"{url}/live/find", json={}).json() == {
        "ours": ["Ahri", "Jax"],
        "theirs": ["Zed"],
        "me": "Ahri",
    }
    assert state["asked"][0].endswith("/puuid-Kai")
    state["answer"] = httpx.Response(404, json={})
    assert client.post(f"{url}/live/find", json={}).status_code == 404


MODEL = "small-model:4b"


@pytest.fixture
def chat(site, group, settings, monkeypatch):  # noqa: F811
    """A pretend Ollama."""
    client, url, _ = group
    state = {
        "sent": [],
        "models": [MODEL],
        "answer": httpx.Response(200, json={"message": {"content": " Dodge it. "}}),
        "error": None,
    }

    def answer(request):
        if state["error"]:
            raise state["error"]
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": m} for m in state["models"]]})
        assert request.url.path == "/api/chat"
        state["sent"].append(json.loads(request.content))
        return state["answer"]

    monkeypatch.setattr(assistant, "transport", httpx.MockTransport(answer))
    settings("assistant_model", MODEL)

    def ask(question="What does Zed do?", **more):
        body = {"theirs": ["Zed"], "ours": ["Ahri"], "me": "Ahri", "question": question, **more}
        return client.post(f"{url}/live/ask", json=body)

    return state, ask


def test_the_chat_gets_champions_and_no_people(chat, db):
    state, ask = chat
    before = [{"role": "user", "content": "Hi"}, {"role": "assistant", "content": "Hello"}]
    assert ask(before=before).json() == {"answer": "Dodge it.", "sources": [], "pictures": {}}
    sent = state["sent"][0]
    system = sent["messages"][0]["content"]
    assert "Zed" in system and "10/9/8" in system and "The player is on Ahri" in system
    assert [m["role"] for m in sent["messages"]] == ["system", "user", "assistant", "user"]
    assert sent["model"] == MODEL and sent["stream"] is False
    whole = json.dumps(sent)
    for private in ("Kai", "SG2", "puuid", "Friends"):
        assert private not in whole
    assert len(db.scalars(select(Question)).all()) == 1


def test_the_chat_works_without_a_game_or_enemies(chat):
    state, ask = chat
    assert ask("Who counters Jax?", theirs=[], ours=[], me=None).status_code == 200
    sent = state["sent"][0]["messages"]
    assert "No enemy champions" in sent[0]["content"]
    assert "## Jax" in sent[-1]["content"] and sent[-1]["content"].endswith("Who counters Jax?")


def test_the_chat_knows_the_draft(chat):
    state, ask = chat
    draft = {"side": "red", "turn": "our pick", "bans": ["Jax"], "seat": 2}
    draft["ideas"] = [{"champion": "Ahri", "seat": 2, "win": 52.34}]
    assert ask("What next?", ours=[], me=None, seats={"Zed": 1}, draft=draft).status_code == 200
    said = state["sent"][0]["messages"][-1]["content"]
    assert "on red side. Now: our pick" in said and "Their picks: Zed jungle" in said
    assert "Ahri mid (52.3% to win)" in said and "nobody can pick them: Jax" in said
    assert "The player plays mid." in said
    draft["ideas"][0]["win"] = 101
    assert ask("What next?", draft=draft).status_code == 422


def test_friends_in_one_game_share_the_start_of_the_prompt(chat):
    """Ollama only reads what is new, so everything that differs has to come last."""
    state, ask = chat
    ask(theirs=["Zed", "Jax"], ours=["Ahri"], me="Ahri")
    ask(theirs=["Jax", "Zed"], ours=["Ahri"], me=None)
    one, two = (s["messages"][0]["content"] for s in state["sent"])
    same = one.index("# The player's team")
    assert one[:same] == two[:same] and "Zed" in one[:same] and "Jax" in one[:same]


def test_the_chat_shows_only_when_the_model_is_there(chat, settings, group):  # noqa: F811
    state, ask = chat
    client, url, _ = group

    def shown():
        assistant.installed.cache_clear()
        return client.get(f"{url}/live").json()["chat"]

    assert shown() is True
    state["models"] = ["another:1b"]  # still downloading
    assert shown() is False
    state["error"] = httpx.ConnectError("no")
    assert shown() is False
    state["error"], state["models"] = None, [MODEL]
    settings("assistant_model", "")
    assert shown() is False and ask().status_code == 409 and state["sent"] == []
    sheet = client.post(f"{url}/live/sheet", json={"theirs": ["Zed"]}).json()[0]
    assert sheet["abilities"][0]["key"] == "Passive" and sheet["build"] is None


def test_the_model_reads_the_champions_before_the_first_question(chat, group):  # noqa: F811
    state, ask = chat
    client, url, _ = group
    teams = {"theirs": ["Zed"], "ours": ["Ahri"], "me": "Ahri"}
    assert client.post(f"{url}/live/ready", json=teams).status_code == 202
    assistant.reading.join()
    ask()
    early, asked = state["sent"]
    assert early["messages"][0] == asked["messages"][0]
    assert early["options"]["num_ctx"] == asked["options"]["num_ctx"]  # or it would load again
    assert early["options"]["num_predict"] == 1


def test_a_failed_question_doesnt_count(chat, db):
    state, ask = chat
    for error, said in (
        (httpx.ConnectError("no"), "isn't working"),
        (httpx.ReadTimeout("slow"), "too long"),
    ):
        state["error"] = error
        answer = ask()
        assert answer.status_code == 503 and said in answer.json()["detail"]
    state["error"] = None
    for status, said in ((503, "busy"), (500, "isn't working"), (404, "isn't working")):
        state["answer"] = httpx.Response(status, json={"error": "secret detail"})
        answer = ask()
        assert answer.status_code == 503 and said in answer.json()["detail"]
        assert "secret" not in answer.text
    state["answer"] = httpx.Response(200, json={"message": {"content": ""}})
    assert ask().status_code == 503
    assert db.scalars(select(Question)).all() == []


def test_the_chat_has_other_limits(chat, monkeypatch):
    state, ask = chat
    assert ask(theirs=["Nobody"]).status_code == 422
    assert ask(question="x" * 401).status_code == 422
    assert ask(before=[{"role": "assistant", "content": "Hi"}]).status_code == 422
    assert ask(before=[{"role": "system", "content": "Hi"}] * 2).status_code == 422
    monkeypatch.setattr(assistant, "HOURLY", 1)
    assert ask().status_code == 200
    assert "questions in an hour" in ask().json()["detail"]


def test_a_model_in_ollamas_cloud_is_refused():
    """The whole point is that nothing leaves the server."""
    with pytest.raises(ValueError, match="cloud"):
        Settings(assistant_model="big-model:100b-cloud")


def test_the_chat_gets_no_tips_against_your_own_champion(site, db):
    sheet = live.sheet_for(db, live.Teams(ours=["Ahri"], theirs=["Zed"], me="Ahri"))
    enemy, mine = sheet.split("# The player's team")
    assert "tip against it: Dodge." in enemy and "tip against" not in mine


@pytest.mark.parametrize(
    ("stays", "in_memory", "sent"),
    [(True, False, [-1]), (True, True, []), (False, True, ["30m"]), (False, False, [])],
)
def test_the_model_stays_loaded_unless_switched_off(monkeypatch, settings, stays, in_memory, sent):
    stop, asked = threading.Event(), []

    def answer(request):
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": MODEL}]})
        if request.url.path == "/api/ps":
            stop.set()  # one look is enough here
            return httpx.Response(200, json={"models": [{"name": MODEL}] if in_memory else []})
        asked.append(json.loads(request.content)["keep_alive"])
        return httpx.Response(200, json={"message": {"content": ""}})

    monkeypatch.setattr(assistant, "transport", httpx.MockTransport(answer))
    settings("assistant_model", MODEL)
    settings("assistant_stays_loaded", stays)
    assistant.installed.cache_clear()
    assistant.keep_loaded(stop)
    if assistant.reading.ident:
        assistant.reading.join()
    assistant.installed.cache_clear()
    assert asked == sent


def test_ollama_being_away_does_not_stop_the_watch(monkeypatch, settings):
    stop, looks = threading.Event(), []

    def answer(request):
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": MODEL}]})
        looks.append(1)
        if len(looks) == 3:
            stop.set()
        return httpx.Response(500)

    monkeypatch.setattr(assistant, "transport", httpx.MockTransport(answer))
    monkeypatch.setattr(assistant, "LOOKS", 0)
    settings("assistant_model", MODEL)
    assistant.installed.cache_clear()
    assistant.keep_loaded(stop)
    assistant.installed.cache_clear()
    assert len(looks) == 3


def test_the_app_starts_and_ends_the_watch(monkeypatch, settings):
    began = []
    monkeypatch.setattr(assistant, "keep_loaded", began.append)
    settings("assistant_model", MODEL)
    with TestClient(create_app()):
        pass
    assert len(began) == 1 and began[0].is_set()
