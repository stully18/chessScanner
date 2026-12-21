import asyncio
import os
import time
from collections import Counter
from urllib.parse import quote

import httpx
from PySide6.QtCore import Signal
from PySide6.QtWidgets import QLabel

from review import parse


def archive_counts(records, target):
    counts = Counter()
    seen = set()
    for game in records:
        pgn = game.get("pgn")
        key = game.get("url") or pgn
        if not pgn or key in seen or game.get("rules") != "chess":
            continue
        seen.add(key)
        try:
            parsed = parse(pgn)[0]
        except ValueError:
            continue
        board = parsed.board()
        for move in parsed.mainline_moves():
            if board.epd() == target:
                counts[board.san(move)] += 1
                break
            board.push(move)
    return counts


def summary(counts, total, source):
    if not counts or not total:
        return f"No matching games · {source}"
    highest = max(counts.values())
    moves = ", ".join(move for move, count in counts.items() if count == highest)
    return f"{moves} · {highest / total:.0%} of {total:,} games · {source}"


class Popularity(QLabel):
    ready = Signal(str, str)

    def __init__(self, window, review):
        super().__init__()
        self.setWordWrap(True)
        self.runtime = window.runtime
        self.library = window.library
        self.speed = review.control.split(" ", 1)[0].lower()
        self.cache = {}
        self.pending = None
        self.ready.connect(self.finish)

    def display(self, board):
        self.board = board
        self.setText(self.cache.get(board.epd(), "Looking up moves…" if self.pending else ""))

    def request(self):
        key = self.board.epd()
        if self.pending or key in self.cache:
            return
        self.setText("Looking up moves…")
        records = [game for batch in self.library.loaded.values() for game in batch]
        self.pending = self.runtime.submit(
            self.lookup(self.board, records, self.library.player)
        )

    async def lookup(self, board, records, player):
        token = os.getenv("LICHESS_TOKEN")
        if token and player and self.speed in ("rapid", "blitz", "bullet"):
            try:
                result = await self.explorer(board, player, token)
                self.ready.emit(board.epd(), result)
                return
            except (httpx.HTTPError, ValueError, KeyError, TypeError):
                pass
        counts = await asyncio.to_thread(archive_counts, records, board.epd())
        self.ready.emit(board.epd(), summary(counts, sum(counts.values()), "Loaded Chess.com games"))

    async def explorer(self, board, player, token):
        async with httpx.AsyncClient(timeout=8) as client:
            stats = await client.get(
                f"https://api.chess.com/pub/player/{quote(player, safe='')}/stats",
                headers={"User-Agent": "chessScanner (github.com/stully18/chessScanner)"},
            )
            stats.raise_for_status()
            rating = stats.json()["chess_" + self.speed]["last"]["rating"]
            bands = (0, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500)
            lower = max(bound for bound in bands if bound <= rating)
            upper = next((bound for bound in bands if bound > rating), None)
            band = f"{lower}–{upper - 1}" if upper else "2500+"
            async with self.runtime.lichess_lock:
                if time.monotonic() < self.runtime.lichess_retry:
                    raise ValueError("Cooling down")
                response = await client.get(
                    "https://explorer.lichess.org/lichess",
                    headers={"Authorization": f"Bearer {token}"},
                    params={"fen": board.fen(), "ratings": lower, "speeds": self.speed,
                            "topGames": 0, "recentGames": 0},
                )
                if response.status_code == 429:
                    self.runtime.lichess_retry = time.monotonic() + 60
                response.raise_for_status()
                data = response.json()

        def games(entry):
            return sum(entry[field] for field in ("white", "black", "draws"))

        counts = {move["san"]: games(move) for move in data["moves"]}
        return summary(counts, games(data), f"Lichess {band} · {self.speed}")

    def finish(self, key, result):
        self.pending = None
        self.cache[key] = result
        self.display(self.board)
