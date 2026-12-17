"""Offline end-to-end check for the installed desktop executable."""

import time
import chess
from PySide6.QtCore import QEvent, Qt
from PySide6.QtGui import QKeyEvent
from review import parse, Review


def check(app, window):
    def wait_for(condition):
        deadline = time.monotonic() + 60
        while not condition():
            if time.monotonic() > deadline:
                raise TimeoutError(window.review.progress.text())
            app.processEvents()
            time.sleep(0.01)

    try:
        assert not window.library.loaded
        game = parse("1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0")[0]
        r = Review(game, False)
        window.open_game(r)
        view = window.review
        assert r.cursor == 0 and not view.board.side
        for i, widget in enumerate([view.list, view.details, view.nav[2]], 1):
            app.sendEvent(
                widget, QKeyEvent(QEvent.KeyPress, Qt.Key_Right, Qt.NoModifier)
            )
            assert r.cursor == i
        view.seek(6)
        wait_for(lambda: view.progress.text() == "Review complete")
        assert len(r.scores) == 8 and r.cursor == 6
        assert r.scores[7].result == "1-0"
        assert 6 in r.verified
        view.toggle()
        assert view.board.board is r.positions[5]
        assert view.board.arrow in view.board.board.legal_moves
        view.play(view.board.arrow)
        wait_for(lambda: r.branch_score is not None)
        assert r.cursor == 6 and len(r.labels) == 7
        view.seek(6)
        assert r.branch is None and view.board.board.peek() == chess.Move.from_uci(
            "g8f6"
        )
        window.back()
        assert window.review is None
    finally:
        window.close()
