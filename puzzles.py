import asyncio

import chess
import httpx
from PySide6.QtCore import Signal
from PySide6.QtWidgets import QComboBox, QHBoxLayout, QLabel, QVBoxLayout, QWidget

from board import Board
from library import button


class Puzzles(QWidget):
    received = Signal(object, str)

    def __init__(self, runtime, back):
        super().__init__()
        self.runtime = runtime
        self.pending = None
        self.cooldown = 0
        self.solution = ()
        self.index = 0
        layout = QVBoxLayout(self)
        controls = QHBoxLayout()
        layout.addLayout(controls)
        controls.addWidget(button("Games", back))
        self.daily_button = button("Daily puzzle", lambda: self.load(True))
        controls.addWidget(self.daily_button)
        self.difficulty = QComboBox()
        self.difficulty.addItems(["Easiest", "Easier", "Normal", "Harder", "Hardest"])
        self.difficulty.setCurrentText("Normal")
        self.difficulty.setAccessibleName("Random puzzle difficulty")
        controls.addWidget(QLabel("Random difficulty"))
        controls.addWidget(self.difficulty)
        self.random_button = button("Random puzzle", lambda: self.load(False))
        controls.addWidget(self.random_button)
        controls.addStretch()
        self.status = QLabel("Choose a daily or random puzzle.")
        self.status.setWordWrap(True)
        layout.addWidget(self.status)
        self.board = Board()
        self.board.setEnabled(False)
        self.board.moved.connect(self.play)
        layout.addWidget(self.board, 1)
        self.received.connect(self.show_result)

    def load(self, daily):
        if self.pending is not None:
            return
        self.daily_button.setEnabled(False)
        self.random_button.setEnabled(False)
        self.board.setEnabled(False)
        self.status.setText("Loading puzzle…")
        self.pending = self.runtime.submit(
            self.fetch(daily, self.difficulty.currentText().lower())
        )

    async def fetch(self, daily, difficulty):
        loop = asyncio.get_running_loop()
        try:
            if loop.time() < self.cooldown:
                self.received.emit(None, "Lichess is limiting requests. Try again in a minute.")
                return
            async with httpx.AsyncClient(timeout=10) as client:
                endpoint = "daily" if daily else "next"
                response = await client.get(
                    f"https://lichess.org/api/puzzle/{endpoint}",
                    params=None if daily else {"difficulty": difficulty},
                )
                if response.status_code == 429:
                    self.cooldown = loop.time() + 60
                    self.received.emit(None, "Lichess is limiting requests. Try again in a minute.")
                    return
                response.raise_for_status()
                puzzle = response.json()["puzzle"]
            position = chess.Board(puzzle["fen"])
            check = position.copy()
            solution = tuple(puzzle["solution"])
            if not solution:
                raise ValueError("Missing solution")
            for move in solution:
                check.push_uci(move)
            title = "Daily puzzle" if daily else f"Random puzzle · {difficulty.title()}"
            self.received.emit((position, solution), f"{title} · Rating {puzzle['rating']}")
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            self.received.emit(None, "Could not load a puzzle from Lichess. Try again.")

    def show_result(self, result, message):
        self.pending = None
        self.daily_button.setEnabled(True)
        self.random_button.setEnabled(True)
        self.status.setText(message)
        if result is not None:
            position, self.solution = result
            self.index = 0
            self.side = position.turn
            self.title = message
            self.board.show_position(position, self.side, None, None)
        self.board.setEnabled(self.index < len(self.solution))

    def play(self, move):
        if self.index >= len(self.solution):
            return
        if move.uci() != self.solution[self.index]:
            self.status.setText(f"{self.title} · Try another move.")
            return
        position = self.board.board.copy()
        position.push(move)
        self.index += 1
        if self.index < len(self.solution):
            position.push_uci(self.solution[self.index])
            self.index += 1
        self.board.show_position(position, self.side, None, None)
        solved = self.index == len(self.solution)
        self.status.setText(f"{self.title} · {'Solved!' if solved else 'Correct. Find the next move.'}")
        self.board.setEnabled(not solved)

    def cancel(self):
        if self.pending is not None:
            self.pending.cancel()
