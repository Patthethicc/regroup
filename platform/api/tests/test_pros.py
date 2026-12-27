import httpx
import pytest

from synergy import pros
from synergy.analysis.twins import twin
from synergy.models import ProTables, now
from tests.test_games import bring_in, game, group, server  # noqa: F401
from tests.test_live import site  # noqa: F401


def row(n, player, champion="Ahri", role="Mid", **more):
    return {
        "game": f"G{n}",
        "player": player,
        "team": "T1",
        "champion": champion,
        "role": role,
        "kills": "2",
        "deaths": "1",
        "assists": "2",
        "cs": "300",
        "vision": "30",
        "team_kills": "8",
        "items": "Sword;Part;",
        "rune": "R",
        "won": "Yes",
        "minutes": "30",
        "league": "LCK",
        **more,
    }


@pytest.fixture
def wiki(monkeypatch, site):  # noqa: F811
    state = {"rows": [row(n, "Faker") for n in range(6)], "asked": [], "limited": 0}

    def answer(request):
        state["asked"].append(dict(request.url.params))
        if state["limited"]:
            state["limited"] -= 1
            return httpx.Response(200, json={"error": {"code": "ratelimited"}})
        at = int(request.url.params["offset"])
        found = state["rows"][at : at + pros.PAGE]
        return httpx.Response(200, json={"cargoquery": [{"title": r} for r in found]})

    monkeypatch.setattr(pros, "transport", httpx.MockTransport(answer))
    monkeypatch.setattr(pros.time, "sleep", lambda s: None)
    return state


def test_reads_every_page_and_counts_builds(wiki, db, monkeypatch):
    monkeypatch.setattr(pros, "PAGE", 4)
    wiki["rows"][5] = row(5, "Knight (Zhuo Ding)", won="No")
    wiki["limited"] = 1
    pros.refresh()
    assert [a["offset"] for a in wiki["asked"]] == ["0", "0", "4"]
    found = pros.current(db)
    assert found["games"] == 6
    assert found["builds"]["Ahri|2"] == {
        "games": 6,
        "wins": 5,
        "runes": [["R", 6]],
        "items": [["Sword", 6]],  # finished items only
        "by": [["Faker", 5], ["Knight", 1]],
    }
    pros.refresh()
    assert len(wiki["asked"]) == 3  # fresh for a week


def test_a_failure_keeps_the_old_numbers(wiki, db):
    pros.refresh()
    db.get(ProTables, 1).checked_at = now() - 2 * pros.FRESH
    db.commit()
    wiki["limited"] = pros.TRIES
    pros.refresh()
    db.expire_all()
    assert pros.current(db)["games"] == 6
    asked = len(wiki["asked"])
    pros.refresh()
    assert len(wiki["asked"]) == asked  # not again straight away


def test_the_closest_style_wins_and_a_support_is_not_judged_on_farm():
    def pro(name, champions, **style):
        return {"name": name, "seat": 2, "team": "T", "games": 30, "style": style} | {
            "champions": champions
        }

    calm = pro("Calm", {"Ahri": 9}, deaths=-1.0, vision=1.0)
    wild = pro("Wild", {"Ahri": 4, "Zed": 5}, deaths=1.5, vision=-1.0)
    found = twin(2, (12, {"deaths": 1.4, "vision": -0.8}), ["Zed", "Ahri", "Jax"], [calm, wild])
    assert found["pro"] == {"name": "Wild", "team": "T"}
    assert found["alike"] == ["die more", "ward less"]
    assert [(w["champion"], w["pro"], w["games"]) for w in found["watch"]] == [
        ("Zed", "Wild", 5),
        ("Ahri", "Wild", 4),
    ]
    # Too few games of ours to talk about style, but still somebody to watch: who plays it most.
    few = twin(2, (3, {"deaths": 1.4}), ["Ahri"], [calm, wild])
    assert few["pro"] is None and few["watch"][0]["pro"] == "Calm"


def test_the_champion_page_shows_pros(wiki, group):  # noqa: F811
    owner, url, _ = group
    pros.refresh()
    shown = owner.get(f"{url}/champions/Ahri").json()["pros"]
    assert [(b["seat"], b["games"], b["by"]) for b in shown] == [(2, 6, [["Faker", 6]])]
    assert owner.get(f"{url}/champions/Zed").json()["pros"] == []
