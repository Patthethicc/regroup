"""Takes the ranked games and pro numbers to another server, so it needn't read them all again.
Nothing about people or groups is in the file.

python -m synergy.carry save FILE
python -m synergy.carry load FILE   (safe to run twice, and while the app is running)
"""

import base64
import gzip
import json
import sys
from datetime import datetime
from pathlib import Path

from sqlalchemy import DateTime, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from synergy import collect, facts
from synergy.config import get_settings
from synergy.db import get_engine
from synergy.models import DraftGame, ProTables

GAMES = DraftGame.__table__
# The app's old name. Files saved before the rename carry it, so it stays.
KIND, STEP = "team-review ranked games 1", 500


def save(path: Path) -> int:
    with Session(get_engine()) as db:
        rows = [dict(r) for r in db.execute(select(GAMES)).mappings()]
        pros = db.get(ProTables, 1)
        kept = pros and {
            "checked_at": pros.checked_at.isoformat(),
            "games": pros.games,
            "data": base64.b64encode(pros.data).decode(),
        }
    text = json.dumps(
        {"kind": KIND, "games": rows, "pros": kept}, default=datetime.isoformat, ensure_ascii=False
    )
    path.write_bytes(gzip.compress(text.encode()))
    return sum(r["picks"] is not None for r in rows)


def load(path: Path) -> int:
    """Adds what isn't here yet. Returns how many usable games there are now."""
    try:
        found = json.loads(gzip.decompress(path.read_bytes()))
    except (OSError, EOFError, ValueError) as error:
        raise SystemExit(f"{path} can't be read. Copy it again.") from error
    if not isinstance(found, dict) or found.get("kind") != KIND:
        raise SystemExit(f"{path} isn't a file made by this app.")
    dates = [c.name for c in GAMES.columns if isinstance(c.type, DateTime)]
    for row in found["games"]:
        row.update({d: datetime.fromisoformat(row[d]) for d in dates if row.get(d)})
        row["read_at"] = None  # not read from Riot here
    facts.refresh()  # says which season it is, and which items are finished
    with Session(get_engine()) as db:
        if not facts.current(db):
            raise SystemExit("Riot's champion facts didn't load. Check the internet and try again.")
        for i in range(0, len(found["games"]), STEP):
            db.execute(insert(GAMES).values(found["games"][i : i + STEP]).on_conflict_do_nothing())
        if (pros := found["pros"]) and not db.get(ProTables, 1):
            when, data = datetime.fromisoformat(pros["checked_at"]), base64.b64decode(pros["data"])
            db.add(ProTables(id=1, checked_at=when, games=pros["games"], data=data))
        db.commit()
        if want := get_settings().draft_games:
            collect.trim(db, want)
        collect.build(db)
        db.commit()
        return collect.held(db)


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("save", "load"):
        raise SystemExit(__doc__)
    count = (save if sys.argv[1] == "save" else load)(Path(sys.argv[2]))
    print(f"{count:,} usable ranked games", "saved." if sys.argv[1] == "save" else "are here now.")
