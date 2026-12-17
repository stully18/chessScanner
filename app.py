import ctypes
import sys
from collections import Counter
from pathlib import Path

import chess
from PySide6.QtCore import Qt, QEvent, QTimer
from PySide6.QtWidgets import (
    QApplication,
    QPushButton,
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QScrollArea,
    QStackedWidget,
    QStyle,
    QVBoxLayout,
    QWidget,
)

from board import Board
from studio import Player, Moves, Momentum, header, card, row, text, theme, badge
from library import Library, button
from review import TURNS
from runtime import Runtime


def label(text=""):
    w = QLabel(text)
    w.setTextFormat(Qt.PlainText)
    w.setWordWrap(True)
    return w


def system_flag(action):
    value = ctypes.c_int()
    if sys.platform == "win32" and ctypes.windll.user32.SystemParametersInfoW(
        action, 0, ctypes.byref(value), 0
    ):
        return value.value
    return None


def high_contrast():
    if sys.platform != "win32":
        return False

    class Contrast(ctypes.Structure):
        _fields_ = [
            ("size", ctypes.c_uint),
            ("flags", ctypes.c_uint),
            ("scheme", ctypes.c_void_p),
        ]

    info = Contrast()
    info.size = ctypes.sizeof(info)
    ctypes.windll.user32.SystemParametersInfoW(0x42, info.size, ctypes.byref(info), 0)
    return bool(info.flags & 1)


class Reviewer(QWidget):
    def __init__(self, window, r, token):
        super().__init__()
        self.window = window
        self.r = r
        self.token = token
        self.before = False
        self.origin = None
        self.animate = system_flag(0x1042) != 0 and self.style().styleHint(
            QStyle.SH_Widget_Animate
        )
        self.bottom = r.side
        self.route = []
        self.timer = QTimer(self)
        self.timer.timeout.connect(self.advance)
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        name = chess.COLOR_NAMES[r.side].title()
        h = r.game.headers
        header(layout, f"●  {h[name]}   {h.get(name + 'Elo', '—')}", window.back)
        workspace = QVBoxLayout()
        workspace.setContentsMargins(16, 6, 16, 14)
        workspace.setSpacing(12)
        layout.addLayout(workspace, 1)
        self.progress = label("Starting local analysis…")
        self.progress.setObjectName("progress")
        export = button("↓   Export PGN", self.export)
        export.setObjectName("export")
        title = text(f"{h['White']} vs. {h['Black']}")
        title.setMinimumWidth(130)
        title.setToolTip(title.text())
        title.setObjectName("title")
        control = text(r.control, "clock")
        control.setVisible(bool(r.control))
        row(
            workspace,
            button("←   Library", window.back),
            title,
            control,
            self.progress,
            None,
            export,
        )
        body = QHBoxLayout()
        body.setSpacing(16)
        workspace.addLayout(body, 1)
        left = card(body, 7)
        self.top = Player()
        self.lower = Player()
        self.board = Board()
        self.board.moved.connect(self.play)
        left.addWidget(self.top)
        left.addWidget(self.board, 1)
        left.addWidget(self.lower)

        self.nav = []
        self.first = button("|‹", lambda: self.seek(0))
        self.last = button("›|", lambda: self.seek(len(r.moves) - 1))
        for w, title in [
            (self.first, "First position (Home)"),
            (self.last, "Last position (End)"),
        ]:
            w.setAccessibleName(title)
            w.setToolTip(title)
            w.setObjectName("nav")
        for symbol, d, jump in [
            ("«", -1, True),
            ("‹", -1, False),
            ("›", 1, False),
            ("»", 1, True),
        ]:
            w = button(symbol, lambda d=d, jump=jump: self.step(d, jump))
            title = ("Next" if d > 0 else "Previous") + (
                " turning point" if jump else " move"
            )
            w.setAccessibleName(title)
            w.setToolTip(
                title
                + "  "
                + ("Ctrl+" if jump else "")
                + ("Right" if d > 0 else "Left")
            )
            w.setObjectName("next" if d == 1 and not jump else "nav")
            self.nav.append(w)
        self.overlay = button("Before move   B", self.toggle)
        self.overlay.setCheckable(True)
        flip = button("⇅   F", self.flip)
        flip.setAccessibleName("Flip board")
        flip.setToolTip("Flip board (F)")
        row(left, self.first, *self.nav, self.last, None, self.overlay, flip)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setMinimumWidth(395)
        panel = QWidget()
        panel.setObjectName("panel")
        scroll.setWidget(panel)
        body.addWidget(scroll, 5)
        right = QVBoxLayout(panel)
        right.setContentsMargins(0, 0, 0, 0)
        right.setSpacing(12)
        momentum = card(right)
        self.score = text("", "score")
        self.score.setToolTip("Positive favors White, negative favors Black")
        row(momentum, text("Match momentum", "heading"), None, self.score)
        self.chart = Momentum(r)
        self.chart.selected.connect(self.seek)
        momentum.addWidget(self.chart)
        row(
            momentum,
            text("Click the chart to jump to a move", "muted"),
            None,
            text("●  Blunder", "played"),
            text("●  Best", "best"),
        )
        coach = card(right)
        self.san = text("", "move")
        self.grade = text()
        self.delta = text("", "muted")
        row(coach, self.san, self.grade, None, self.delta)
        self.takeaway = label()
        coach.addWidget(self.takeaway)
        self.details = QPushButton("Engine details")
        self.details.setCheckable(True)
        self.details.setObjectName("details")
        self.details.toggled.connect(lambda: self.render())
        self.bestLabel = text("", "best")
        self.playedLabel = text("", "played")
        row(coach, self.bestLabel, self.playedLabel, None, self.details)
        self.info = label()
        self.info.setObjectName("info")
        self.line = button("Explore engine line", self.explore)
        self.back_line = button("Return to game", lambda: self.seek(r.cursor))
        for w in [self.info, self.line, self.back_line]:
            coach.addWidget(w)
        moves = card(right, 1)
        self.count = text("", "muted")
        row(moves, text("Move list", "heading"), None, self.count)
        self.list = Moves(r)
        self.list.selected.connect(self.seek)
        moves.addWidget(self.list, 1)
        self.summary = label()
        self.summary.setObjectName("summary")
        moves.addWidget(self.summary)
        self.swing = button("", lambda: self.seek(self.swing_ply))
        moves.addWidget(self.swing)
        self.settings = ""
        self.render()
        self.totals()

    def flip(self):
        self.bottom = not self.bottom
        self.render()

    def export(self):
        path, _ = QFileDialog.getSaveFileName(
            self, "Export original game", "game.pgn", "PGN (*.pgn)"
        )
        if path:
            try:
                Path(path).write_text(str(self.r.game) + "\n", encoding="utf8")
            except OSError as exc:
                self.progress.setText(str(exc))

    def accept(self, kind, data):
        r = self.r
        changed = []
        if kind == "settings":
            self.settings = data
        if kind == "status":
            if data == "Review complete":
                badge(self.progress, "Review complete", "#34D399")
            else:
                self.progress.setStyleSheet("")
                self.progress.setText(data)
        if kind == "score":
            n, s = data
            r.scores[n] = s
            self.progress.setText(
                f"Analyzed {len(r.scores)} / {len(r.positions)} positions"
            )
            changed = [n, n + 1]
        if kind == "verified":
            n, b, p = data
            r.verified[n] = (b, p)
            changed = [n]
        if kind == "branch":
            rev, s = data
            if rev != r.revision:
                return
            r.branch_score = s
        for n in changed:
            r.update(n)
            if n in r.labels:
                self.list.mark(n, r)
        if changed:
            self.totals()
        self.render()

    def totals(self):
        r = self.r
        lines = []
        for color in chess.COLORS:
            counts = Counter(
                v for i, v in r.labels.items() if r.positions[i - 1].turn == color
            )
            if counts:
                lines.append(
                    chess.COLOR_NAMES[color].title()
                    + "   "
                    + " · ".join(f"{v} {k}" for k, v in counts.items())
                )
        self.summary.setVisible(bool(lines))
        swings = [
            (abs(a.expected(True) - b.expected(True)), i)
            for i, (a, b) in r.verified.items()
            if r.labels.get(i) in TURNS
        ]
        self.swing.setVisible(bool(swings))
        if swings:
            loss, self.swing_ply = max(swings)
            self.swing.setText(
                f"Largest verified swing   {r.moves[self.swing_ply]}   ({loss:.0%})    →"
            )
        self.summary.setText("\n".join(lines))

    def step(self, d, jump=False, repeat=False):
        self.settle()
        n = self.r.jump(d) if jump else self.r.cursor + d
        if n is None:
            return
        if jump and self.animate and abs(n - self.r.cursor) > 1:
            self.travel(n)
        else:
            self.seek(n, not repeat)

    def travel(self, n):
        """Replay every ply up to a turning point so each move is visible."""
        c = self.r.cursor
        d = 1 if n > c else -1
        self.before = False
        self.route = list(range(c + d, n + d, d))
        pace = max(90, min(280, 2400 // len(self.route)))
        self.board.anim.setDuration(int(pace * 0.8))
        self.timer.start(pace)
        self.advance()

    def advance(self):
        if self.route:
            self.seek(self.route.pop(0), True, True)
        if not self.route:
            self.stop_route()

    def stop_route(self):
        self.route = []
        self.timer.stop()

    def settle(self):
        """Finish a turning-point replay at once when new input arrives."""
        if self.route:
            target = self.route[-1]
            self.stop_route()
            self.seek(target)

    def prioritize(self):
        r = self.r
        rt = self.window.runtime
        rt.submit(rt.focus(self.token, r.cursor, r.revision, r.branch))

    def seek(self, n, animate=False, route=False):
        r = self.r
        if not route:
            self.stop_route()
            self.board.anim.setDuration(125)
        if not 0 <= n < len(r.positions):
            return
        motion = (
            animate
            and self.animate
            and not self.before
            and r.branch is None
            and abs(n - r.cursor) == 1
        )
        self.before = False
        r.seek(n)
        if not self.route:
            self.prioritize()
        self.render(motion)

    def toggle(self):
        self.settle()
        if not self.r.cursor or self.r.branch is not None:
            return
        self.before = not self.before
        self.render()

    def play(self, move):
        self.stop_route()
        if self.r.branch is None:
            self.origin = self.r.cursor - int(self.before)
        self.r.vary(self.board.board, [move])
        self.before = False
        self.prioritize()
        self.render()

    def explore(self):
        self.stop_route()
        self.origin, moves = self.line_data
        self.r.vary(self.r.positions[self.origin], moves)
        self.before = False
        self.prioritize()
        self.render()

    def render(self, animate=False):
        r = self.r
        n = r.cursor
        branch = r.branch is not None
        best, played = r.pair(n)
        alt = n > 0 and best and best.pv and best.pv[0] != r.positions[n].peek()
        b = r.branch if branch else r.positions[n - int(self.before)]
        score = r.branch_score if branch else best if self.before else r.scores.get(n)
        hint = best.pv[0] if alt and not branch and not self.route else None
        self.board.played = r.positions[n].peek() if self.before and hint else None
        self.board.ghost = None
        if hint:
            piece = r.positions[n - 1].piece_at(hint.from_square)
            if hint.promotion:
                piece = chess.Piece(hint.promotion, piece.color)
            self.board.ghost = (hint.to_square, piece)
        self.board.show_position(b, self.bottom, hint, score, animate)
        times = (
            r.clocks[n - int(self.before)] if not branch else {True: None, False: None}
        )
        self.top.display(r, not self.bottom, times[not self.bottom])
        self.lower.display(r, self.bottom, times[self.bottom])
        self.score.setText(score.display() if score else "—")
        self.chart.focus_ply = n - int(self.before)
        self.chart.update()
        self.first.setEnabled(n > 0 or branch)
        self.last.setEnabled(n < len(r.moves) - 1 or branch)
        self.overlay.setEnabled(n > 0 and not branch)
        self.overlay.setChecked(self.before)
        self.overlay.setText("After move   B" if self.before else "Before move   B")
        self.back_line.setVisible(branch)
        self.san.setText(
            "Variation" if branch else r.moves[n] if n else "Starting position"
        )
        tag = r.labels.get(n, "") if not branch else ""
        badge(self.grade, tag)
        self.delta.setText(f"{best.display()} → {played.display()}" if tag else "")
        self.bestLabel.clear()
        self.playedLabel.clear()
        message = "Use ← and → to replay the game, or move a piece to try a variation."
        if branch:
            message = f"From ply {self.origin} · " + r.positions[
                self.origin
            ].variation_san(b.move_stack[self.origin :])
        elif n:
            who = "You" if r.positions[n - 1].turn == r.side else "Your opponent"
            move = r.moves[n].split(" ", 1)[1]
            message = f"{who} played {move}."
            if best and best.pv:
                san = r.positions[n - 1].san(best.pv[0])
                self.bestLabel.setText(f"━  Best  {san}")
                self.playedLabel.setText(f"━  Played  {move}")
                if alt:
                    message += f" Stockfish preferred {san}, shown by the teal arrow and faded piece."
                    if not self.before:
                        message += " Press B to see it from the position before the move."
                else:
                    message = f"{who} played {move}, Stockfish’s first choice."
        self.takeaway.setText(message)
        status = (
            "verified" if n in r.verified else "provisional" if tag in TURNS else ""
        )
        self.count.setText(
            f"{n} / {len(r.moves) - 1} plies" + ("  ·  " + status if status else "")
        )
        details = self.details.isChecked()
        self.info.setVisible(details)
        start = n - 1 if n and not branch else n
        source = score if branch or not n else best
        self.line.setVisible(bool(details and source and source.pv and not branch))
        if details:
            info = self.settings
            if source:
                base = b if branch else r.positions[start]
                self.line_data = (start, source.pv)
                info += f"\nDepth {source.depth}   {base.variation_san(source.pv)}"
                if source.wdl:
                    info += f"\nWhite W/D/L per 1000   {tuple(source.wdl.white())}"
                if played and n and not branch:
                    info += f"\nPlayed {played.display()} · depth {played.depth}"
            self.info.setText(info)
        for widget, enabled in zip(
            self.nav,
            [
                r.jump(-1) is not None,
                n > 0,
                n < len(r.moves) - 1,
                r.jump(1) is not None,
            ],
        ):
            widget.setEnabled(enabled)
        self.list.follow(n)


class Window(QStackedWidget):
    def __init__(self):
        super().__init__()
        self.runtime = Runtime()
        self.runtime.event.connect(self.dispatch)
        self.token = 0
        self.library = Library(self.runtime)
        self.library.opened.connect(self.open_game)
        self.addWidget(self.library)
        self.setWindowTitle("chessScanner")
        screen = QApplication.primaryScreen().availableGeometry()
        self.resize(min(1300, screen.width() - 30), min(900, screen.height() - 60))
        self.review = None
        QApplication.instance().installEventFilter(self)

    def dispatch(self, token, kind, value):
        if token == self.token and self.review:
            self.review.accept(kind, value)

    def open_game(self, r):
        self.token += 1
        self.review = Reviewer(self, r, self.token)
        self.addWidget(self.review)
        self.setCurrentWidget(self.review)
        self.runtime.submit(self.runtime.replace(self.token, r.positions))

    def back(self):
        self.review.stop_route()
        self.token += 1
        self.runtime.submit(self.runtime.replace(self.token))
        self.setCurrentWidget(self.library)
        self.removeWidget(self.review)
        self.review.deleteLater()
        self.review = None
        self.library.table.setFocus()

    def eventFilter(self, target, event):
        if (
            event.type() == QEvent.KeyPress
            and self.review
            and isinstance(target, QWidget)
            and target.window() is self
            and event.modifiers() == Qt.NoModifier
        ):
            view = self.review
            shortcuts = {
                Qt.Key_B: view.toggle,
                Qt.Key_F: view.flip,
                Qt.Key_Home: lambda: view.seek(0),
                Qt.Key_End: lambda: view.seek(len(view.r.moves) - 1),
            }
            if event.key() in shortcuts:
                if not event.isAutoRepeat():
                    shortcuts[event.key()]()
                return True
        if (
            event.type() == QEvent.KeyPress
            and self.review
            and isinstance(target, QWidget)
            and target.window() is self
            and event.key() in (Qt.Key_Left, Qt.Key_Right)
            and event.modifiers() in (Qt.NoModifier, Qt.ControlModifier)
        ):
            self.review.step(
                1 if event.key() == Qt.Key_Right else -1,
                bool(event.modifiers() & Qt.ControlModifier),
                event.isAutoRepeat(),
            )
            return True
        return super().eventFilter(target, event)

    def closeEvent(self, event):
        self.library.updates.cancel()
        self.library.cancel()
        self.runtime.shutdown()
        super().closeEvent(event)


if __name__ == "__main__":
    app = QApplication(sys.argv)
    if not high_contrast():
        app.setStyleSheet(theme())
    window = Window()
    window.show()
    if "--smoke-test" in sys.argv:
        from smoke import check

        check(app, window)
        sys.exit(0)
    if getattr(sys, "frozen", False):
        window.library.updates.start()
    else:
        window.library.updates.hide()
    window.library.refresh()
    sys.exit(app.exec())
