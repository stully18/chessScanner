import ctypes
import sys
from collections import Counter
from pathlib import Path

import chess
from PySide6.QtCore import Qt, QEvent
from PySide6.QtWidgets import (
    QApplication,
    QCheckBox,
    QFileDialog,
    QHBoxLayout,
    QLabel,
    QListWidget,
    QScrollArea,
    QStackedWidget,
    QStyle,
    QVBoxLayout,
    QWidget,
)

from board import Board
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
        layout = QVBoxLayout(self)
        head = QHBoxLayout()
        layout.addLayout(head)
        head.addWidget(button("‹  Library", window.back))
        self.progress = label("Starting local analysis…")
        head.addWidget(self.progress, 1)
        head.addWidget(button("Export PGN", self.export))
        body = QHBoxLayout()
        layout.addLayout(body, 1)
        left = QVBoxLayout()
        body.addLayout(left, 3)

        def player(side):
            name = chess.COLOR_NAMES[side].title()
            return label(
                f"{name}    {r.game.headers[name]}   ·   {r.game.headers.get(name + 'Elo', '—')}"
            )

        left.addWidget(player(not r.side))
        self.board = Board()
        left.addWidget(self.board, 1)
        self.board.moved.connect(self.play)
        left.addWidget(player(r.side))
        nav = QHBoxLayout()
        left.addLayout(nav)
        self.nav = []
        for text, d, jump in [
            ("«", -1, True),
            ("‹", -1, False),
            ("›", 1, False),
            ("»", 1, True),
        ]:
            w = button(text, lambda d=d, jump=jump: self.step(d, jump))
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
            w.setObjectName("nav")
            self.nav.append(w)
            nav.addWidget(w)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        panel = QWidget()
        scroll.setWidget(panel)
        body.addWidget(scroll, 2)
        right = QVBoxLayout(panel)
        self.score = label()
        self.score.setObjectName("title")
        self.takeaway = label()
        self.overlay = button("Before move", self.toggle)
        self.back_line = button("Return to game", lambda: self.seek(self.r.cursor))
        self.details = QCheckBox("Engine details")
        self.details.toggled.connect(lambda: self.render())
        self.info = label()
        self.line = button("Explore engine line", self.explore)
        self.list = QListWidget()
        self.list.setMinimumHeight(150)
        self.list.setAccessibleName("Game moves")
        self.list.addItems(r.moves)
        self.list.currentRowChanged.connect(self.seek)
        self.summary = label()
        self.settings = ""
        for w in (
            self.score,
            self.takeaway,
            self.overlay,
            self.back_line,
            self.details,
            self.info,
            self.line,
            self.list,
            self.summary,
        ):
            right.addWidget(w, int(w == self.list))
        self.render()
        self.totals()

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
                tag = r.labels[n]
                marker = ("◆ " if n in r.verified else "◇ ") if tag in TURNS else ""
                self.list.item(n).setText(f"{r.moves[n]}     {marker}{tag}")
        if changed:
            self.totals()
        self.render()

    def totals(self):
        r = self.r
        lines = [f"Result   {r.result}    ·    ◇ provisional   ◆ verified"]
        for color in chess.COLORS:
            counts = Counter(
                v for i, v in r.labels.items() if r.positions[i - 1].turn == color
            )
            lines.append(
                chess.COLOR_NAMES[color].title()
                + "   "
                + ", ".join(f"{v} {k}" for k, v in counts.items())
            )
        swings = [
            (abs(a.expected(True) - b.expected(True)), i)
            for i, (a, b) in r.verified.items()
            if r.labels.get(i) in TURNS
        ]
        if swings:
            loss, i = max(swings)
            lines.append(
                f"Largest verified swing   {r.moves[i]} ({loss:.0%} expected score)"
            )
        self.summary.setText("\n".join(lines))

    def step(self, d, jump=False, repeat=False):
        n = self.r.jump(d) if jump else self.r.cursor + d
        if n is not None:
            self.seek(n, not jump and not repeat)

    def prioritize(self):
        r = self.r
        rt = self.window.runtime
        rt.submit(rt.focus(self.token, r.cursor, r.revision, r.branch))

    def seek(self, n, animate=False):
        r = self.r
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
        self.prioritize()
        self.render(motion)

    def toggle(self):
        self.before = not self.before
        self.render()

    def play(self, move):
        if self.r.branch is None:
            self.origin = self.r.cursor - int(self.before)
        self.r.vary(self.board.board, [move])
        self.before = False
        self.prioritize()
        self.render()

    def explore(self):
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
        self.board.show_position(
            b, r.side, best.pv[0] if self.before and alt else None, score, animate
        )
        self.score.setText(
            ("Before · " if self.before else "")
            + (
                "White +  /  Black −    " + score.display()
                if score
                else "Waiting for evaluation"
            )
        )
        self.overlay.setVisible((self.before or bool(alt)) and not branch)
        self.overlay.setText("After move" if self.before else "Before move")
        self.back_line.setVisible(branch)
        text = "Choose a move or play a variation on the board."
        if branch:
            text = f"Variation from ply {self.origin} · " + r.positions[
                self.origin
            ].variation_san(b.move_stack[self.origin :])
        elif n:
            text = r.moves[n]
            if best and played:
                who = "You" if r.positions[n - 1].turn == r.side else "Opponent"
                move = r.positions[n - 1].san(r.positions[n].peek())
                tag = r.labels[n]
                text = f"{tag} · {who} played {move}"
                if tag == "Best":
                    text += ", the engine’s first choice."
                else:
                    text += f" ({best.display()} → {played.display()})"
                    if alt:
                        san = r.positions[n - 1].san(best.pv[0])
                        text += f", and Stockfish preferred {san}"
                    text += "."
        self.takeaway.setText(text)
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
        if self.list.currentRow() != n:
            self.list.blockSignals(True)
            self.list.setCurrentRow(n)
            self.list.scrollToItem(self.list.item(n))
            self.list.blockSignals(False)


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
        self.resize(1140, 780)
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
        self.library.cancel()
        self.runtime.shutdown()
        super().closeEvent(event)


STYLE = """
QWidget {background:#141d26; color:#e5ebef; font: 10pt 'Segoe UI';}
QLabel#title {font-size:16pt; font-weight:600; color:#72dfbd}
QPushButton,QLineEdit,QComboBox,QHeaderView::section {background:#253440; padding:8px; border:1px solid #354853; border-radius:5px}
QPushButton:hover {background:#34534f}
QPushButton:disabled {color:#718490}
QPushButton#nav {font-size:19pt; padding:2px}
QAbstractItemView {alternate-background-color:#1a2631; selection-background-color:#245e56; selection-color:white; border:0}
QListWidget::item {padding:5px}
QPushButton:focus,QComboBox:focus,QLineEdit:focus,QAbstractItemView:focus {border:1px solid #72dfbd}
"""


if __name__ == "__main__":
    app = QApplication(sys.argv)
    if not high_contrast():
        app.setStyleSheet(STYLE)
    window = Window()
    window.show()
    if "--smoke-test" in sys.argv:
        from smoke import check

        check(app, window)
        sys.exit(0)
    window.library.refresh()
    sys.exit(app.exec())
