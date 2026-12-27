import json
from datetime import date

import httpx
import pytest

from synergy import china
from synergy.models import ChinaTables, now
from tests.test_games import bring_in, game, group, server  # noqa: F401
from tests.test_live import site  # noqa: F401

# Ahri (key 0 in the pretend facts), Zed (1) and Jax (2), in Tencent's own format.
AHRI = "1_0_T0_MIDDLE_52.69_5.1_11.8_2_0_0_0_1$1$57.5$3.1|2$999$60.0$9_1$2$45.2$-3_1$1$60$9$5"
ZED = "2_1_T1_TOP_48.1_1.2_0.4__0_0_0___"


@pytest.fixture
def page(monkeypatch, site):  # noqa: F811
    state = {"rows": [AHRI, ZED], "asked": [], "text": None}

    def answer(request):
        state["asked"].append(dict(request.url.params))
        text = json.dumps({"dtstatdate": "20261226", "datadetails": "#".join(state["rows"])})
        value = text if state["text"] is None else state["text"]
        return httpx.Response(200, json={"code": 0, "data": {"_fieldValues": {"R1": value}}})

    monkeypatch.setattr(china, "transport", httpx.MockTransport(answer))
    monkeypatch.setattr(china, "FEWEST", 2)
    return state


def test_reads_the_super_server_and_counters_from_all_of_china(page, group, db):  # noqa: F811
    owner, url, _ = group
    assert owner.get(f"{url}/drafts").json()["china"] is None
    china.refresh()
    assert [(a["itier"], a["version_id"]) for a in page["asked"]] == [
        ("88", "16.24"),
        ("255", "16.24"),
    ]
    found = owner.get(f"{url}/drafts").json()["china"]
    assert (found["day"], found["patch"]) == ("2026-12-26", "16.24")
    assert found["rows"][0] == {
        "champion": "Ahri",
        "role": "mid",
        "win": 52.69,
        "picked": 5.1,
        "banned": 11.8,
    }
    # 999 is a champion we don't know yet, so it's left out.
    assert found["lanes"]["Ahri|mid"] == {"good": [["Zed", 57.5]], "bad": [["Jax", 45.2]]}
    assert found["lanes"]["Zed|top"] == {"good": [], "bad": []}
    assert owner.get("/api/collecting").json()["china"] == "2026-12-26"
    china.refresh()
    assert len(page["asked"]) == 2  # fresh for a while


@pytest.mark.parametrize("text", ["", "nonsense", '{"dtstatdate":"20261226","datadetails":"1_0"}'])
def test_a_bad_answer_keeps_the_old_numbers(page, db, text):
    china.refresh()
    db.get(ChinaTables, 1).checked_at = now() - 2 * china.FRESH
    db.commit()
    page["text"] = text
    china.refresh()
    db.expire_all()
    assert china.current(db).day == date(2026, 12, 26) and len(china.current(db).data["rows"]) == 2
    asked = len(page["asked"])
    china.refresh()
    assert len(page["asked"]) == asked  # not again straight away


def test_a_win_rate_that_is_not_one_is_refused(page, db):
    page["rows"][0] = AHRI.replace("52.69", "5269")
    china.refresh()
    assert china.current(db) is None


def test_can_be_switched_off(page, db, settings):
    china.refresh()
    settings("china_data", False)
    assert china.current(db) is None
    china.refresh()
    assert len(page["asked"]) == 2
