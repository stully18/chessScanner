"""Offline Qt components for the Game Reviewer & Engine design."""

import sys
from pathlib import Path

import chess
from PySide6.QtCore import QPointF, QRectF, Qt, Signal
from PySide6.QtGui import QColor, QFontDatabase, QPainter, QPainterPath, QPen
from PySide6.QtWidgets import (
    QApplication,
    QFrame,
    QHBoxLayout,
    QHeaderView,
    QLabel,
    QPushButton,
    QStyledItemDelegate,
    QTableWidget,
    QTableWidgetItem,
    QToolTip,
    QVBoxLayout,
    QWidget,
)

from review import TURNS

TEAL = "#4FDBC8"
GRADES = {
    "Best": "#34D399",
    "Good": "#86EFAC",
    "Inaccuracy": "#FBBF24",
    "Mistake": "#FB923C",
    "Blunder": "#F87171",
    "Allows mate": "#F87171",
    "Missed mate": "#FB923C",
    "Found mate": "#22D3EE",
}


def theme():
    root = Path(sys.executable if getattr(sys, "frozen", False) else __file__).parent
    for font in (root / "fonts").glob("*.ttf"):
        QFontDatabase.addApplicationFont(str(font))
    return STYLE


def text(value="", role=""):
    w = QLabel(value)
    w.setTextFormat(Qt.PlainText)
    w.setObjectName(role)
    return w


def badge(w, grade, color=None):
    w.setText(grade)
    w.setVisible(bool(grade))
    if grade and QApplication.instance().styleSheet():
        fill = color or GRADES.get(grade, TEAL)
        w.setStyleSheet(
            f"background:{fill}; color:#09100D; border-radius:10px; font-weight:600; font-size:12px; padding:2px 9px;"
        )


def row(layout, *widgets):
    line = QHBoxLayout()
    line.setSpacing(9)
    layout.addLayout(line)
    for w in widgets:
        if w is None:
            line.addStretch()
        else:
            line.addWidget(w)
    return line


def card(parent, stretch=0):
    frame = QFrame()
    frame.setObjectName("card")
    parent.addWidget(frame, stretch)
    box = QVBoxLayout(frame)
    box.setContentsMargins(14, 11, 14, 11)
    box.setSpacing(8)
    return box


def header(layout, player, back=None, updates=None):
    frame = QFrame()
    frame.setObjectName("shell")
    layout.addWidget(frame)
    box = QHBoxLayout(frame)
    box.setContentsMargins(18, 9, 18, 9)
    icon = text("♞", "logo")
    icon.setAlignment(Qt.AlignCenter)
    icon.setFixedSize(32, 32)
    box.addWidget(icon)
    box.addWidget(text("chessScanner", "heading"))
    box.addSpacing(16)
    for name, active in (("Library", back is None), ("Reviewer", back is not None)):
        tab = QPushButton(name)
        tab.setObjectName("active" if active else "tab")
        if not active and back:
            tab.clicked.connect(back)
        else:
            tab.setFocusPolicy(Qt.NoFocus)
            if not active:
                tab.setDisabled(True)
                tab.setToolTip("Open a game in the library to review it")
        box.addWidget(tab)
    box.addStretch()
    if updates:
        box.addWidget(updates)
    account = text(player, "account")
    box.addWidget(account)
    return account


class Player(QFrame):
    def __init__(self):
        super().__init__()
        line = QHBoxLayout(self)
        line.setContentsMargins(0, 0, 0, 0)
        self.dot = text()
        self.name = text("", "heading")
        self.rating = text("", "muted")
        self.result = text()
        self.color = text("", "muted")
        self.clock = text("", "clock")
        for w in [
            self.dot,
            self.name,
            self.rating,
            self.result,
            None,
            self.color,
            self.clock,
        ]:
            if w:
                line.addWidget(w)
            else:
                line.addStretch()

    def display(self, r, side, seconds):
        name = chess.COLOR_NAMES[side].title()
        self.color.setText(name)
        self.name.setText(r.game.headers[name])
        self.rating.setText(r.game.headers.get(name + "Elo", "—"))
        self.dot.setText("●" if side else "◉")
        if QApplication.instance().styleSheet():
            self.dot.setStyleSheet(
                "font-size:18px;color:" + ("#DCE5DE" if side else "#859490")
            )
        result = {
            "1-0": "Win" if side else "Loss",
            "0-1": "Loss" if side else "Win",
            "1/2-1/2": "Draw",
        }.get(r.result, "")
        badge(
            self.result,
            r.result + "  " + result if result and r.side == side else "",
            {"Win": "#34D399", "Loss": "#F87171"}.get(result, TEAL),
        )
        self.clock.setText(
            "–:––"
            if seconds is None
            else f"{int(seconds) // 60:02}:{int(seconds) % 60:02}"
        )


class Momentum(QWidget):
    selected = Signal(int)

    def __init__(self, r):
        super().__init__()
        self.r = r
        self.focus_ply = 0
        self.setMinimumHeight(62)
        self.setMaximumHeight(102)
        self.setMouseTracking(True)
        self.setCursor(Qt.PointingHandCursor)
        self.setAccessibleName(
            "Match momentum. Positive scores favor White. Use the move list to navigate."
        )
        self.setObjectName("plot")
        self.setAttribute(Qt.WA_StyledBackground)

    def index_at(self, x):
        return round(
            max(0, min(1, (x - 9) / max(1, self.width() - 18)))
            * (len(self.r.moves) - 1)
        )

    def mousePressEvent(self, event):
        if event.button() == Qt.LeftButton:
            self.selected.emit(self.index_at(event.position().x()))

    def mouseMoveEvent(self, event):
        n = self.index_at(event.position().x())
        score = self.r.scores.get(n)
        QToolTip.showText(
            event.globalPosition().toPoint(),
            f"{self.r.moves[n]}   {score.display() if score else 'Pending'}   {self.r.labels.get(n, '')}",
            self,
        )

    def paintEvent(self, event):
        p = QPainter(self)
        p.setRenderHint(QPainter.Antialiasing)
        mid = self.height() / 2
        step = (self.width() - 18) / max(1, len(self.r.moves) - 1)
        p.setPen(QPen(QColor("#526560"), 1, Qt.DashLine))
        p.drawLine(QPointF(8, mid), QPointF(self.width() - 8, mid))
        last = None
        dots = []
        for n in range(len(self.r.moves)):
            s = self.r.scores.get(n)
            if s is None:
                last = None
                continue
            cp = s.raw.white().score(mate_score=10000)
            point = QPointF(
                9 + step * n, mid - max(-600, min(600, cp)) * (mid - 9) / 600
            )
            if last is not None:
                area = QPainterPath(last)
                area.lineTo(point)
                area.lineTo(point.x(), mid)
                area.lineTo(last.x(), mid)
                p.fillPath(area, QColor(20, 184, 166, 48))
                p.setPen(QPen(QColor(TEAL), 2))
                p.drawLine(last, point)
            last = point
            dots.append((n, point))
        x = 9 + self.focus_ply * step
        p.setPen(QPen(QColor("#859490"), 1, Qt.DotLine))
        p.drawLine(QPointF(x, 4), QPointF(x, self.height() - 4))
        for n, pt in sorted(dots, key=lambda pair: pair[0] == self.focus_ply):
            current = n == self.focus_ply
            grade = self.r.labels.get(n)
            if step < 5 and not current and grade not in TURNS:
                continue
            radius = 5.5 if current else 4 if grade in TURNS else 2.6
            p.setBrush(QColor("#DDE4DF" if current else GRADES.get(grade, TEAL)))
            p.setPen(QPen(QColor("#09100D"), 1))
            p.drawEllipse(pt, radius, radius)
        p.end()


class MoveDelegate(QStyledItemDelegate):
    def paint(self, p, option, index):
        super().paint(p, option, index)
        grade = index.data(Qt.UserRole + 1)
        if not grade:
            return
        p.save()
        p.setRenderHint(QPainter.Antialiasing)
        font = p.font()
        font.setFamily("Geist")
        font.setPixelSize(12)
        font.setBold(True)
        p.setFont(font)
        width = p.fontMetrics().horizontalAdvance(grade) + 16
        rect = QRectF(
            option.rect.right() - width - 7, option.rect.center().y() - 9, width, 20
        )
        p.setBrush(QColor(GRADES[grade]))
        p.setPen(Qt.NoPen)
        p.drawRoundedRect(rect, 10, 10)
        p.setPen(QColor("#09100D"))
        p.drawText(rect, Qt.AlignCenter, grade)
        p.restore()


class Moves(QTableWidget):
    selected = Signal(int)

    def __init__(self, r):
        start = r.positions[0].fullmove_number
        super().__init__(
            (r.positions[-2].fullmove_number - start + 1) if len(r.moves) > 1 else 0, 2
        )
        self.setAccessibleName("Move list, White and Black")
        self.setEditTriggers(QTableWidget.NoEditTriggers)
        self.setSelectionMode(QTableWidget.SingleSelection)
        self.setShowGrid(False)
        self.setMinimumHeight(110)
        self.horizontalHeader().hide()
        self.horizontalHeader().setSectionResizeMode(QHeaderView.Stretch)
        self.verticalHeader().setDefaultSectionSize(32)
        self.verticalHeader().setFixedWidth(45)
        self.setVerticalHeaderLabels([f"{start + i}." for i in range(self.rowCount())])
        self.setItemDelegate(MoveDelegate(self))
        self.cells = {}
        for i, b in enumerate(r.positions[:-1], 1):
            item = QTableWidgetItem(r.moves[i].split(" ", 1)[1])
            item.setData(Qt.UserRole, i)
            self.setItem(b.fullmove_number - start, int(not b.turn), item)
            self.cells[i] = item
        self.currentItemChanged.connect(self.changed)
        self.cellActivated.connect(self.clicked_cell)

    def clicked_cell(self, row, col):
        item = self.item(row, col)
        if item:
            self.selected.emit(item.data(Qt.UserRole))

    def changed(self, item, old):
        if item:
            self.selected.emit(item.data(Qt.UserRole))

    def mark(self, n, r):
        tag = r.labels[n]
        item = self.cells[n]
        if QApplication.instance().styleSheet():
            item.setData(Qt.UserRole + 1, tag)
        else:
            item.setText(r.moves[n].split(" ", 1)[1] + "  " + tag)
        desc = f"{r.moves[n]}  {tag}"
        if tag in TURNS:
            desc += " · verified" if n in r.verified else " · provisional"
        item.setToolTip(desc)
        item.setData(Qt.AccessibleTextRole, desc)

    def follow(self, n):
        item = self.cells.get(n)
        if self.currentItem() is item:
            return
        self.blockSignals(True)
        if item:
            self.setCurrentItem(item)
            self.scrollToItem(item)
        else:
            self.setCurrentCell(-1, -1)
        self.blockSignals(False)


STYLE = """
QWidget {color:#DDE4DF; font: 14px 'Geist'}
QStackedWidget, QDialog, QScrollArea, QWidget#panel {background:#0E1512}
QLabel, QCheckBox {background:transparent}
QFrame#shell {background:#161D1A; border-bottom:1px solid #3C4947}
QFrame#card {background:#1A211E; border:1px solid #3C4947; border-radius:9px}
QLabel#logo {background:#4FDBC8; color:#003731; border-radius:6px; font:23px 'Segoe UI Symbol'}
QLabel#heading {font:600 15px 'Sora'}
QLabel#title {font:600 18px 'Sora'}
QLabel#muted,QLabel#summary {font-size:12px;color:#BBCAC6}
QLabel#score,QLabel#move {font:700 19px 'Geist Mono'}
QLabel#score,QLabel#progress,QLabel#best {color:#4FDBC8}
QLabel#played {color:#F87171}
QLabel#progress,QLabel#best,QLabel#played,QCheckBox {font-size:13px;font-weight:600}
QLabel#clock,QLabel#account,QLabel#info {background:#09100D; border:1px solid #3C4947; border-radius:5px; padding:4px 9px;font: 13px 'Geist Mono'}
QLabel#account {color:#4FDBC8}
QWidget#plot {background:#09100D;border-radius:5px}
QPushButton,QLineEdit,QComboBox,QHeaderView::section {background:#242C28;padding:7px 10px;border:1px solid #3C4947;border-radius:5px;font:600 13px 'Geist'}
QPushButton#tab {background:#09100D;border-color:#09100D;color:#BBCAC6}
QPushButton#details {padding:3px 7px;font-size:12px}
QPushButton#active,QPushButton#export {color:#4FDBC8}
QPushButton#nav,QPushButton#next {font:600 18px 'Segoe UI Symbol';padding:3px 10px;min-height:26px}
QPushButton#next:enabled,QPushButton#primary,QPushButton:checked {color:#003731;background:#4FDBC8}
QPushButton:hover,QPushButton#next:hover,QPushButton#primary:hover {background:#30544C;color:white;border-color:#4FDBC8}
QPushButton:disabled {color:#687973}
QAbstractItemView {background:#161D1A;alternate-background-color:#1A211E;selection-background-color:#25453D;selection-color:#4FDBC8;border:0}
QTableWidget {font: 13px 'Geist Mono'}
QTableWidget::item {padding-left:9px;border-bottom:1px solid #2F3633}
QHeaderView::section {border-radius:0;color:#BBCAC6;border:0}
QScrollArea {border:0}
QScrollBar:vertical {background:#161D1A;width:9px}
QScrollBar::handle:vertical {background:#526560;border-radius:4px;min-height:24px}
QScrollBar::add-line:vertical,QScrollBar::sub-line:vertical {height:0}
QPushButton:focus,QComboBox:focus,QLineEdit:focus,QAbstractItemView:focus {border:1px solid #4FDBC8}
"""
