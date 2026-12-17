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

        def press(key):
            app.sendEvent(view.list, QKeyEvent(QEvent.KeyPress, key, Qt.NoModifier))

        press(Qt.Key_F)
        assert view.board.side and not r.side
        press(Qt.Key_F)
        press(Qt.Key_End)
        assert r.cursor == 7
        press(Qt.Key_Home)
        assert r.cursor == 0
        view.list.setCurrentCell(2, 1)
        assert r.cursor == 6
        wait_for(lambda: view.progress.text() == "Review complete")
        assert len(r.scores) == 8 and r.cursor == 6
        assert r.scores[7].result == "1-0"
        assert 6 in r.verified
        assert (
            view.chart.index_at(9) == 0
            and view.chart.index_at(view.chart.width() - 9) == 7
        )
        view.chart.selected.emit(0)
        target = r.jump(1)
        view.step(1, jump=True)
        seen = {r.cursor}
        while view.route:
            app.processEvents()
            seen.add(r.cursor)
            time.sleep(0.005)
        assert r.cursor == target
        assert not view.animate or seen == set(range(1, target + 1))
        view.swing.click()
        assert r.cursor == 6
        best = r.pair(6)[0].pv[0]
        assert best != r.positions[6].peek()
        assert view.board.arrow == best and view.board.ghost[0] == best.to_square
        press(Qt.Key_B)
        assert view.board.played == r.positions[6].peek()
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
