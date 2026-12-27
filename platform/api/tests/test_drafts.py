import base64
import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from pydantic import SecretStr
from sqlalchemy import func, select

from synergy import collect
from synergy import riot as client_code
from synergy.analysis.champions import tables
from synergy.models import DraftGame, DraftTables, LadderPlayer, now
from tests.test_games import bring_in, game, group, server  # noqa: F401

BOARD = {
    "side": "red",
    "players": {},
    "ours": {"top": "Ornn"},
    "theirs": [{"champion": "Jax", "role": None}, None, None, None, None],
    "bans": {"ours": ["Ahri", *[None] * 4], "theirs": [None] * 5},
    "order": ["top"],
}


def numbers(packed):
    """An independent reading of the packed pairs, for numbers under 128."""
    return list(base64.b64decode(packed))


def picks(*names):
    return [[n, 100, 300, 0] for n in names]


def test_tables_count_wins_pairs_and_matchups():
    ten = picks("A", "B", "C", "D", "E", "F", "G", "H", "I", "J")
    # A's side won 15 of 20 on the old patch and 5 of 10 on the new one.
    old = [("16.9", i < 15, ten) for i in range(20)]
    new = [("16.10", i < 5, ten) for i in range(10)]
    made = tables(old + new)
    assert made["patch"] == "16.10" and made["matches30"] == 30
    assert made["rows"][0] == ["A", 0, 5, 10, 20, 30, [100, 300, 0]]
    assert made["rows"][5] == ["F", 0, 5, 10, 10, 30, [100, 300, 0]]
    # A with B to E: never opponents. A into F to J: 30 games and 20 wins, both counted twice.
    assert numbers(made["matchup"])[:14] == [0, 0, 0, 0, *[60, 40] * 5]
    assert numbers(made["synergy"])[:13] == [*[60, 40] * 4, 0, 0, 0, 0, 0]


def test_a_rare_role_is_left_out():
    ten = picks("A", "B", "C", "D", "E", "F", "G", "H", "I", "J")
    odd = picks("B", "A", "C", "D", "E", "F", "G", "H", "I", "J")
    made = tables([("16.9", True, ten)] * 25 + [("16.9", True, odd)] * 3)
    assert ["A", 0] in [r[:2] for r in made["rows"]]
    assert ["A", 1] not in [r[:2] for r in made["rows"]]


@pytest.fixture
def ladder(monkeypatch, settings):
    state = {"asked": [], "status": 200, "queue": 440, "since": [], "patch": None}

    def answer(request):
        path = request.url.path
        state["asked"].append(path)
        if state["status"] != 200:
            return httpx.Response(state["status"], json={})
        if "/entries/" in path:
            return httpx.Response(200, json=[{"puuid": p + request.url.host} for p in "ab"])
        if path.endswith("/ids"):
            state["since"].append(int(request.url.params["startTime"]))
            region = {"sea": "SG2", "asia": "KR"}[request.url.host.split(".")[0]]
            return httpx.Response(200, json=[f"{region}_{n}" for n in (1, 2, 3)])
        number = int(path.split("_")[1])
        found = game(number, seconds=300 if number == 3 else 1800)
        found["info"]["gameCreation"] = int(client_code.time.time() * 1000)
        found["info"]["gameVersion"] = state["patch"] or found["info"]["gameVersion"]
        return httpx.Response(200, json=found)

    settings("riot_api_key", SecretStr("test-key"))
    settings("draft_regions", "SG2")
    settings("draft_games", 2)
    monkeypatch.setattr(client_code, "transport", httpx.MockTransport(answer))
    monkeypatch.setattr(client_code, "PACE", timedelta(0))
    monkeypatch.setattr(client_code.time, "sleep", lambda s: None)
    return state


def test_collects_until_there_are_enough_and_keeps_nobody(ladder, db):
    collect.collect()
    assert collect.held(db) == 2
    saved = db.scalars(select(DraftGame).where(DraftGame.picks.is_not(None))).all()
    assert saved[0].picks[0][0] == "ChampTop" and saved[0].patch == "16.24"
    assert "puuid" not in str([g.picks for g in saved])
    assert db.get(DraftTables, 1).games == 2
    # The one who was read is forgotten. The remake is remembered, so it isn't fetched again.
    assert db.scalar(select(func.count()).select_from(LadderPlayer)) == 1
    asked = len(ladder["asked"])
    collect.collect()
    assert not [p for p in ladder["asked"][asked:] if "SG2_" in p]


def old_game(db, name, days, patch="16.20"):
    row = DraftGame(
        id=name,
        patch=patch,
        played_at=now() - timedelta(days=days),
        blue_won=True,
        picks=picks(*"ABCDEFGHIJ"),
    )
    db.add(row)
    db.commit()


def test_each_region_fills_its_own_share(ladder, db, settings):
    settings("draft_regions", "SG2, KR")
    settings("draft_games", 4)
    collect.collect()
    assert (collect.held(db, "SG2"), collect.held(db, "KR")) == (2, 2)
    settings("draft_games", 2)  # a smaller store keeps both
    collect.collect()
    assert collect.held(db, "SG2") >= 1 and collect.held(db, "KR") >= 1


def test_a_full_store_swaps_its_oldest_games_for_new_ones(ladder, db):
    old_game(db, "SG2_older", 90)
    old_game(db, "SG2_newer", 40)
    collect.collect()
    assert set(db.scalars(select(DraftGame.id).where(DraftGame.picks.is_not(None)))) == {
        "SG2_1",
        "SG2_2",
    }
    # It only asked for games newer than the oldest one it had, so none comes back.
    oldest = (now() - timedelta(days=90)).timestamp()
    assert abs(ladder["since"][0] - oldest) < 5


def test_only_this_season_is_collected(ladder, db, settings):
    settings("draft_regions", "SG2")
    settings("draft_games", 10)
    ladder["patch"] = "15.24.1"
    collect.collect(seconds=0.5)
    assert collect.held(db) == 0
    assert ladder["since"][0] == datetime(2026, 1, 1, tzinfo=UTC).timestamp()


def test_last_season_goes_once_the_new_one_has_enough(ladder, db, settings, monkeypatch):
    old_game(db, "SG2_last-season", 20, "15.24")
    settings("draft_regions", "SG2")
    settings("draft_games", 10)
    collect.collect(seconds=0.5)
    assert collect.held(db) == 3  # too few new ones to do without it
    monkeypatch.setattr(collect, "ENOUGH", 2)
    collect.collect(seconds=0.5)
    assert collect.held(db) == 2
    assert db.get(DraftGame, "SG2_last-season") is None


def test_collecting_stops_when_riot_refuses_or_it_is_off(ladder, db, settings):
    ladder["status"] = 403
    collect.collect()
    assert len(ladder["asked"]) == 1
    settings("draft_games", 0)
    collect.collect()
    assert len(ladder["asked"]) == 1


def test_the_page_waits_for_enough_games(server, group, db):  # noqa: F811
    owner, url, group_id = group
    server["games"]["SG2_1"] = game(1)
    bring_in(group_id)
    seen = owner.get(f"{url}/drafts").json()
    assert (seen["collected"], seen["needed"], seen["tables"]) == (0, 3000, None)
    assert len(seen["players"]) == 5
    rows = [p for p in seen["players"].values() if p[0]["role"] == "adc"][0]
    assert (rows[0]["champion"], rows[0]["games"], rows[0]["wins"]) == ("ChampBottom", 1, 1)
    assert "puuid" not in str(seen)
    data = collect.pack({"format": 1})
    db.add(DraftTables(id=1, games=3000, data=data))
    db.commit()
    assert owner.get(f"{url}/drafts").json()["tables"] == {"format": 1}


def test_saved_drafts(group, browser):  # noqa: F811
    owner, url, _ = group
    rin, sol = browser("Rin"), browser("Sol")
    made = rin.post(f"{url}/drafts", json={"name": " Ornn into Jax ", "board": BOARD})
    assert made.status_code == 201 and made.json()["name"] == "Ornn into Jax"
    seen = sol.get(f"{url}/drafts").json()["drafts"][0]
    assert (seen["author"], seen["can_delete"], seen["board"]) == ("Rin", False, BOARD)
    for wrong in ({"side": "green"}, {"ours": {"top": "<b>"}}, {"theirs": []}, {"extra": 1}):
        body = {"name": "x", "board": BOARD | wrong}
        assert rin.post(f"{url}/drafts", json=body).status_code == 422
    one = f"{url}/drafts/{made.json()['id']}"
    assert sol.delete(one).status_code == 403
    assert browser("Stranger").get(f"{url}/drafts").status_code == 404
    assert owner.delete(f"{url}/drafts/{uuid.uuid4()}").status_code == 404
    assert owner.delete(one).status_code == 204
    assert owner.get(f"{url}/drafts").json()["drafts"] == []


def test_says_whether_games_are_arriving(ladder, db, group, browser, settings, monkeypatch):  # noqa: F811
    from synergy.routes import collecting

    owner = group[0]

    def seen():
        return owner.get("/api/collecting").json()

    assert browser().get("/api/collecting").status_code == 401
    assert seen()["state"] == "stopped"  # no worker runs in the tests
    monkeypatch.setattr(collecting, "worker_alive", lambda db: True)
    assert (seen()["state"], seen()["last_read"]) == ("waiting", None)
    settings("draft_games", 5)
    old_game(db, "SG2_old", 40)
    db.get(DraftGame, "SG2_old").read_at = now() - timedelta(hours=3)
    db.commit()
    assert (seen()["state"], seen()["last_hour"]) == ("waiting", 0)
    collect.collect(seconds=0.5)
    now_on = seen()
    assert (now_on["state"], now_on["games"], now_on["last_hour"]) == ("reading", 3, 2)
    assert now_on["regions"][0] | {"last_read": 0} == {
        "region": "SG2",
        "games": 3,
        "wanted": 5,
        "last_hour": 2,
        "last_read": 0,
    }
    ladder["status"] = 403
    collect.collect(seconds=0.5)
    assert seen()["state"] == "refused"
    settings("riot_api_key", SecretStr(""))
    assert seen()["state"] == "no_key"
    settings("draft_games", 0)
    assert seen()["state"] == "off"
