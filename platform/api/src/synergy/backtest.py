"""Does the draft model call games it hasn't seen? Learns from older games, asks about the newest.

uv run python -m synergy.backtest games.json     then, in the web folder:
node scripts/backtest.ts ../api/games.json
"""

import json
import sys
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from synergy.analysis.champions import tables
from synergy.db import get_engine
from synergy.models import DraftGame

HELD_OUT = 0.2


def main(path: str) -> None:
    with Session(get_engine()) as db:
        games = db.execute(
            select(DraftGame.patch, DraftGame.blue_won, DraftGame.picks)
            .where(DraftGame.picks.is_not(None))
            .order_by(DraftGame.played_at)
        ).all()
    cut = round(len(games) * (1 - HELD_OUT))
    made = {
        "learned": cut,
        "tables": tables([tuple(g) for g in games[:cut]]),
        "games": [[blue_won, [p[0] for p in picks]] for _, blue_won, picks in games[cut:]],
    }
    Path(path).write_text(json.dumps(made), encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1])
