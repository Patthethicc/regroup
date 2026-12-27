from sqlalchemy import update

from synergy.games import pack, unpack
from synergy.models import GroupMatch, Match
from tests.test_games import bring_in, game, group, server  # noqa: F401


def fill(server, group_id, numbers):
    for i in numbers:
        server["games"][f"SG2_{i}"] = game(i, won=i % 2 == 0)
    bring_in(group_id)


def test_a_goal_needs_forty_games(server, group):  # noqa: F811
    owner, url, group_id = group
    fill(server, group_id, range(39))
    seen = owner.get(f"{url}/practice").json()
    assert (seen["needed"], seen["goal"], seen["habits"][0]["games"]) == (40, None, 39)
    assert owner.post(f"{url}/practice", json={"habit": "cs15"}).status_code == 409
    assert owner.post(f"{url}/practice", json={"habit": "nope"}).status_code == 422


def test_twenty_games_give_one_verdict(server, group, db, browser):  # noqa: F811
    owner, url, group_id = group
    fill(server, group_id, range(40))
    assert browser("Rin").post(f"{url}/practice", json={"habit": "alone"}).status_code == 403
    begun = owner.post(f"{url}/practice", json={"habit": "alone"}).json()
    assert (begun["played"], begun["of"], begun["verdict"]) == (0, 20, None)
    # The newest twenty games, moved to after the start. Nothing in them is different.
    later = begun["started"] + 1000
    for m in db.query(Match).order_by(Match.played_at.desc()).limit(20).all():
        facts = unpack(m.facts)
        facts["info"]["date"] = later
        m.facts, later = pack(facts), later + 1000
    db.commit()
    seen = owner.get(f"{url}/practice")
    assert seen.json()["goal"]["played"] == 20
    assert seen.json()["goal"]["verdict"] == "no clear change"
    assert "puuid" not in seen.text and "fingerprint" not in seen.text
    assert owner.delete(f"{url}/practice").status_code == 204
    after = owner.get(f"{url}/practice").json()
    assert after["goal"] is None and after["past"][0]["played"] == 20


def test_win_streak(server, group, db):  # noqa: F811
    owner, url, group_id = group
    assert owner.get(f"{url}/games").json()["best_streak"] == 0
    for i, won in enumerate([True, True, True, False, True, True]):
        server["games"][f"SG2_{i}"] = game(i, won=won)
    bring_in(group_id)
    seen = owner.get(f"{url}/games").json()
    assert (seen["streak"], seen["best_streak"]) == (2, 3)


def test_notes(server, group, browser, db):  # noqa: F811
    owner, url, group_id = group
    fill(server, group_id, [1])
    notes = f"{url}/games/SG2_1/notes"
    rin = browser("Rin")
    assert rin.post(notes, json={"text": "Hi"}).status_code == 403
    assert owner.post(notes, json={"text": "  "}).status_code == 422
    made = owner.post(notes, json={"text": "Ward before Baron", "minute": 19}).json()
    owner.post(notes, json={"text": "Good game"})
    seen = rin.get(notes).json()
    assert [(n["text"], n["minute"], n["author"]) for n in seen] == [
        ("Good game", None, "Kai"),
        ("Ward before Baron", 19, "Kai"),
    ]
    assert not seen[0]["can_delete"]
    assert rin.delete(f"{notes}/{made['id']}").status_code == 403
    assert owner.delete(f"{notes}/{made['id']}").status_code == 204
    assert len(rin.get(notes).json()) == 1
    assert owner.post(f"{url}/games/SG2_9/notes", json={"text": "x"}).status_code == 404

    other = browser("Other")
    theirs = f"/api/groups/{other.post('/api/groups', json={'name': 'E'}).json()['id']}"
    assert other.get(notes).status_code == 404
    assert other.get(f"{theirs}/games/SG2_1/notes").json() == []
    assert other.post(f"{theirs}/games/SG2_1/notes", json={"text": "x"}).status_code == 404
    db.execute(update(GroupMatch).values(blue=None))
    db.commit()
    assert owner.post(notes, json={"text": "x"}).status_code == 404


def test_wards_are_mapped_only_near_a_saved_position(server, group):  # noqa: F811
    owner, url, group_id = group

    def ward(second, who, kind="YELLOW_TRINKET"):
        return {
            "type": "WARD_PLACED",
            "timestamp": second * 1000,
            "creatorId": who,
            "wardType": kind,
        }

    frames = server["timeline"]["info"]["frames"]
    # The first five people listed by the made-up game are participants 5 to 1.
    frames[5]["events"] = [
        ward(302, 5),
        ward(330, 5),
        ward(301, 5, "BLUE_TRINKET"),
        ward(300, 10),
        ward(299, 5, "CONTROL_WARD"),
    ]
    fill(server, group_id, range(10))
    seen = owner.get(f"{url}/trends").json()["wards"]
    assert seen.keys() == {"0|lane"}
    top = seen["0|lane"]
    assert top["total"] == 30 and len(top["at"]) == 20
    assert top["at"][0] == [336, 666, 0] and top["at"][1][2] == 1
