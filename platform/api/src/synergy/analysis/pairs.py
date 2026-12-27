"""How two champions do against each other or together, read back from the draft tables."""

import base64
import math

import numpy as np

STEADY = 60  # games as expected that every pair is mixed with, so a few lucky ones don't count much
FEWEST = 15  # games before a pair is worth naming


def unpacked(text: str, n: int) -> tuple[np.ndarray, np.ndarray]:
    """The other way round from champions.packed: games and wins of the row's champion."""
    data, at = base64.b64decode(text), 0

    def take() -> int:
        nonlocal at
        value, times = 0, 1
        while True:
            byte = data[at]
            at += 1
            value += (byte & 127) * times
            if byte < 128:
                return value
            times *= 128

    games, wins = np.zeros((n, n), int), np.zeros((n, n), int)
    for a in range(n):
        for b in range(a + 1, n):
            if g := take() // 2:
                games[a, b], wins[a, b] = g, take() // 2
    return games, wins


def odds(rate: float) -> float:
    rate = min(max(rate, 0.02), 0.98)
    return math.log(rate / (1 - rate))


class Pairs:
    def __init__(self, tables: dict):
        self.rows = [(c, role) for c, role, *_ in tables["rows"]]
        self.index = {k: i for i, k in enumerate(self.rows)}
        self.games = [r[5] for r in tables["rows"]]
        self.rate = [(r[4] + 25) / (r[5] + 50) for r in tables["rows"]]
        self.against = unpacked(tables["matchup"], len(self.rows))
        self.beside = unpacked(tables["synergy"], len(self.rows))

    def roles(self, champion: str) -> list[tuple[int, int]]:
        """[role, games], the most played first."""
        found = [(r, self.games[i]) for (c, r), i in self.index.items() if c == champion]
        return sorted(found, key=lambda x: -x[1])

    def pair(self, one: tuple, two: tuple, together: bool) -> dict | None:
        """`rate` is how often the first wins, steadied. `edge` is that against what both their
        own win rates would give, so a strong champion isn't everybody's counter."""
        a, b = self.index.get(one), self.index.get(two)
        if a is None or b is None or a == b:
            return None
        games, wins = self.beside if together else self.against
        g = int(games[min(a, b), max(a, b)])
        w = int(wins[min(a, b), max(a, b)])
        if a > b and not together:
            w = g - w
        x = odds(self.rate[a]) + (1 if together else -1) * odds(self.rate[b])
        expected = 1 / (1 + math.exp(-x))
        rate = (w + STEADY * expected) / (g + STEADY)
        return {"games": g, "rate": rate, "edge": rate - expected}

    def ranked(self, one: tuple, seats: tuple, together: bool = False) -> list[tuple]:
        """[champion, role, pair] for everybody in these roles, best for `one` first."""
        found = [
            (c, r, p)
            for c, r in self.rows
            if r in seats and c != one[0] and (p := self.pair(one, (c, r), together))
        ]
        return sorted((x for x in found if x[2]["games"] >= FEWEST), key=lambda x: -x[2]["rate"])


kept: list[tuple[tuple, Pairs]] = []


def read(tables: dict) -> Pairs:
    """Reading takes a moment, so the newest tables are kept."""
    key = (tables["patch"], tables["matches30"], len(tables["rows"]), hash(tables["matchup"]))
    if not kept or kept[0][0] != key:
        kept[:] = [(key, Pairs(tables))]
    return kept[0][1]
