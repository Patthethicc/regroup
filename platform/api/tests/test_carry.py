import gzip

import pytest
from sqlalchemy import delete, select

from synergy import carry, collect, pros
from synergy.models import DraftGame, DraftTables, ProTables, now
from tests.test_drafts import ladder  # noqa: F401
from tests.test_live import site  # noqa: F401


def test_games_and_pro_numbers_move_to_an_empty_server(ladder, site, db, tmp_path):  # noqa: F811
    collect.collect()
    db.add(
        ProTables(id=1, checked_at=now(), games=7, data=pros.pack({"players": [], "builds": {}}))
    )
    db.commit()
    before = {g.id: (g.played_at, g.patch, g.picks, g.bans) for g in db.scalars(select(DraftGame))}
    file = tmp_path / "games.gz"
    assert carry.save(file) == 2
    assert b"stranger" not in gzip.decompress(file.read_bytes())

    for table in (DraftGame, DraftTables, ProTables):
        db.execute(delete(table))
    db.commit()
    db.expire_all()
    assert carry.load(file) == 2
    assert carry.load(file) == 2  # twice changes nothing
    after = {g.id: (g.played_at, g.patch, g.picks, g.bans) for g in db.scalars(select(DraftGame))}
    assert after == before
    assert db.get(DraftTables, 1).games == 2
    assert pros.current(db)["games"] == 7


def test_a_broken_or_different_file_is_refused(db, tmp_path):
    file = tmp_path / "games.gz"
    for bad in (b"half a file", gzip.compress(b'{"kind": "other"}')):
        file.write_bytes(bad)
        with pytest.raises(SystemExit):
            carry.load(file)
