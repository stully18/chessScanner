import asyncio
import hashlib
from datetime import date, datetime
from pathlib import Path

from PySide6.QtCore import QAbstractTableModel, QModelIndex, Qt, Signal
from PySide6.QtGui import QColor
from PySide6.QtWidgets import (
    QComboBox,
    QFileDialog,
    QHBoxLayout,
    QHeaderView,
    QInputDialog,
    QLabel,
    QLineEdit,
    QPushButton,
    QStyledItemDelegate,
    QStyle,
    QTableView,
    QVBoxLayout,
    QWidget,
)

from archive import day_months, outcome, player_key
from studio import header
from updates import UpdateButton
from review import Review, parse, side_for


def button(name, callback):
    widget = QPushButton(name)
    widget.clicked.connect(lambda: callback())
    widget.setToolTip(name)
    return widget


def combo(name, choices):
    widget = QComboBox()
    widget.setAccessibleName(name)
    widget.addItems(choices)
    return widget


def rating(value):
    return str(value) if value is not None else "—"


def row(g, key):
    white = g.get("white", {})
    black = g.get("black", {})
    if white.get("username", "").lower() == key:
        side, me, them = "White", white, black
    elif black.get("username", "").lower() == key:
        side, me, them = "Black", black, white
    else:
        side, me, them = "—", {}, {}
    when = (
        datetime.fromtimestamp(g["end_time"]) if g.get("end_time") is not None else None
    )
    reason = ""
    if g.get("rules", "chess") != "chess":
        reason = f"Unsupported: {g.get('rules')}"
    elif not g.get("pgn"):
        reason = "Missing PGN"
    return (
        when.strftime("%Y-%m-%d  %H:%M") if when else "—",
        side,
        rating(me.get("rating")),
        them.get("username", "—"),
        rating(them.get("rating")),
        outcome(me.get("result")),
        g.get("time_class") or "—",
        g.get("time_control") or "—",
        reason,
    )


class Games(QAbstractTableModel):
    titles = (
        "Finished · local",
        "Side",
        "Rating",
        "Opponent",
        "Their rating",
        "Result",
        "Class",
        "Clock",
        "Review",
    )

    def __init__(self):
        super().__init__()
        self.rows = []

    def rowCount(self, parent=QModelIndex()):
        return len(self.rows)

    def columnCount(self, parent=QModelIndex()):
        return len(self.titles)

    def headerData(self, i, orientation, role):
        if role == Qt.DisplayRole and orientation == Qt.Horizontal:
            return self.titles[i]

    def data(self, index, role):
        if not index.isValid():
            return
        cells = self.rows[index.row()][0]
        if role in (Qt.DisplayRole, Qt.ToolTipRole):
            return cells[index.column()]
        if role == Qt.ForegroundRole and index.column() == 5:
            return {"Win": QColor("#50d5ab"), "Loss": QColor("#ff9388")}.get(cells[5])


class GameRowHover(QStyledItemDelegate):
    def initStyleOption(self, option, index):
        super().initStyleOption(option, index)
        table = self.parent()
        if table.viewport().underMouse() and table.rowAt(
            table.viewport().mapFromGlobal(table.cursor().pos()).y()
        ) == index.row():
            option.backgroundBrush = QColor("#30544C")
        option.state &= ~QStyle.State_MouseOver


class Library(QWidget):
    training_requested = Signal()
    opened = Signal(object)
    ready = Signal(int, str, object)

    def __init__(self, runtime):
        super().__init__()
        self.runtime = runtime
        self.token = 0
        self.pending = None
        self.player = ""
        self.loaded = {}
        self.months = []
        outer = QVBoxLayout(self)
        outer.setContentsMargins(0, 0, 0, 0)
        self.updates = UpdateButton(runtime)
        self.account = header(outer, "●  stully18", updates=self.updates)
        layout = QVBoxLayout()
        layout.setContentsMargins(18, 10, 18, 16)
        outer.addLayout(layout, 1)
        top = QHBoxLayout()
        layout.addLayout(top)
        self.name = QLineEdit("stully18")
        self.name.setAccessibleName("Chess.com username")
        self.name.returnPressed.connect(self.refresh)
        self.heading = QLabel("Recent games")
        self.heading.setObjectName("title")
        top.addWidget(self.heading, 1)
        top.addWidget(button("Training Puzzles", self.training_requested.emit))
        top.addWidget(self.name)
        top.addWidget(button("Refresh", self.refresh))
        import_button = button("Import PGN", self.import_file)
        import_button.setObjectName("primary")
        top.addWidget(import_button)
        bar = QHBoxLayout()
        layout.addLayout(bar)
        self.day = QLineEdit()
        self.day.setPlaceholderText("YYYY-MM-DD")
        self.day.setAccessibleName("Local completion date")
        self.day.setClearButtonEnabled(True)
        self.day.editingFinished.connect(self.filter_day)
        self.day.textChanged.connect(self.filter)
        self.result = combo("Result", ["All results", "Win", "Draw", "Loss", "Unknown"])
        self.side = combo("Color", ["Both sides", "White", "Black"])
        self.speed = combo(
            "Time class",
            ["All classes", "bullet", "blitz", "rapid", "daily", "classical"],
        )
        for w in (self.result, self.side, self.speed):
            w.currentIndexChanged.connect(self.filter)
        self.month = combo("Archive month", [])
        self.month.activated.connect(lambda _: self.load([self.month.currentText()]))
        for w in (
            self.day,
            self.result,
            self.side,
            self.speed,
            self.month,
            button("Load older games", self.older),
            button("Monthly PGN", self.download),
        ):
            bar.addWidget(w)
        self.coverage = QLabel()
        layout.addWidget(self.coverage)
        self.table = QTableView()
        self.table.setMouseTracking(True)
        self.table.setItemDelegate(GameRowHover(self.table))
        self.table.entered.connect(lambda _: self.table.viewport().update())
        self.table.viewportEntered.connect(self.table.viewport().update)
        self.model = Games()
        self.table.setModel(self.model)
        self.table.setAccessibleName("Recent games")
        self.table.setSelectionBehavior(QTableView.SelectRows)
        self.table.setSelectionMode(QTableView.SingleSelection)
        self.table.verticalHeader().hide()
        self.table.verticalHeader().setDefaultSectionSize(34)
        self.table.setShowGrid(False)
        self.table.setAlternatingRowColors(True)
        for i, width in enumerate([165, 75, 78, 170, 107, 85, 95, 85, 150]):
            self.table.setColumnWidth(i, width)
        self.table.horizontalHeader().setSectionResizeMode(3, QHeaderView.Stretch)
        self.table.horizontalHeader().setMinimumSectionSize(65)
        self.table.activated.connect(self.open_row)
        layout.addWidget(self.table)
        self.status = QLabel()
        self.status.setWordWrap(True)
        layout.addWidget(self.status)
        self.ready.connect(self.receive)

    def cancel(self):
        self.token += 1
        if self.pending:
            self.pending.cancel()

    def run(self, message, task):
        self.cancel()
        token = self.token
        self.status.setText(message)

        async def worker():
            def emit(kind, value):
                self.ready.emit(token, kind, value)

            try:
                await task(emit)
            except Exception as exc:
                emit("status", f"Incomplete · {exc}")

        self.pending = self.runtime.submit(worker())

    def refresh(self):
        name = self.name.text().strip()
        try:
            player_key(name)
        except ValueError as e:
            self.status.setText(str(e))
            return
        if name.lower() != self.player.lower():
            self.loaded.clear()
            self.months = []
            self.month.clear()
            self.day.clear()
            self.filter()
        self.player = name
        self.account.setText("●  " + name)
        self.heading.setText(f"{name}   /   Recent games")
        self.load([], True)

    def older(self):
        months = [m for m in self.months if m not in self.loaded]
        if months:
            self.load(months[:1])
        else:
            self.status.setText("No older archives available.")

    def filter_day(self):
        if not self.day.text():
            return self.filter()
        try:
            wanted = day_months(date.fromisoformat(self.day.text()))
        except (ValueError, OverflowError):
            self.status.setText("Use YYYY-MM-DD for a local date.")
            return
        missing = [m for m in self.months if m in wanted and m not in self.loaded]
        if missing:
            self.load(missing)

    def load(self, months, refresh=False):
        player = self.player
        client = self.runtime.archive
        target = max(12, self.table.viewport().height() // 34 + 1)

        async def fetch(emit):
            queue = months
            if refresh:
                queue = await client.get(player, refresh=True)
                emit("months", queue)
            count = 0
            for i, m in enumerate(queue):
                emit("status", f"Loading {m}…")
                games = await client.get(player, m, refresh and i == 0)
                emit("games", (m, games))
                count += len(games)
                if refresh and count >= target:
                    break
            emit(
                "status",
                "Archive ready · Recent games may be delayed."
                if queue
                else "No archived games.",
            )

        self.run("Loading archives…", fetch)

    def filter(self):
        games = {}
        for batch in self.loaded.values():
            for g in batch:
                key = g.get("url") or hashlib.sha256(str(g).encode()).digest()
                games[key] = g
        rows = []
        for g in sorted(
            games.values(), key=lambda g: g.get("end_time") or 0, reverse=True
        ):
            cells = row(g, self.player.lower())
            if not cells[0].startswith(self.day.text()):
                continue
            if any(
                w.currentIndex() and cells[i] != w.currentText()
                for w, i in ((self.result, 5), (self.side, 1), (self.speed, 6))
            ):
                continue
            rows.append((cells, g))
        self.model.beginResetModel()
        self.model.rows = rows
        self.model.endResetModel()
        months = ", ".join(sorted(self.loaded, reverse=True)) or "none"
        self.coverage.setText(
            f"{len(rows)} games   ·   Loaded {len(self.loaded)}/{len(self.months)} months   ·   {months[:65]}{'…' if len(months) > 65 else ''}"
        )
        self.coverage.setToolTip(months)

    def download(self):
        player, m = self.player, self.month.currentText()
        if not m:
            return
        path, _ = QFileDialog.getSaveFileName(
            self,
            "Save archive",
            player + "-" + m.replace("/", "-") + ".pgn",
            "PGN (*.pgn)",
        )
        if path:

            async def save(emit):
                data = await self.runtime.archive.get(player, m + "/pgn", True)
                await asyncio.to_thread(Path(path).write_bytes, data)
                emit("status", "Monthly PGN saved.")

            self.run("Downloading…", save)

    def import_file(self):
        path, _ = QFileDialog.getOpenFileName(
            self, "Import games", "", "PGN (*.pgn);;All files (*)"
        )
        if path:
            self.read_games(path=path)

    def open_row(self, index):
        cells, g = self.model.rows[index.row()]
        if cells[-1]:
            self.status.setText(cells[-1])
        else:
            self.read_games(record=g)

    def read_games(self, path=None, record=None):
        async def read(emit):
            text = (
                await asyncio.to_thread(Path(path).read_text, encoding="utf-8-sig")
                if path
                else record["pgn"]
            )
            games = await asyncio.to_thread(parse, text)
            if record:
                for color in ("White", "Black"):
                    side = record.get(color.lower(), {})
                    if side.get("rating") is not None:
                        games[0].headers[color + "Elo"] = str(side["rating"])
            emit("picker", (games, record))

        self.run("Reading games…", read)

    def receive(self, token, kind, value):
        if token != self.token:
            return
        if kind == "status":
            self.status.setText(value)
        elif kind == "months":
            self.months = value
            self.month.clear()
            self.month.addItems(value)
            self.filter()
        elif kind == "games":
            m, games = value
            self.loaded[m] = games
            self.filter()
        elif kind == "picker":
            self.status.setText("Ready")
            games, record = value
            game = games[0]
            if len(games) > 1:
                names = [
                    f"{i + 1}. {g.headers['White']} – {g.headers['Black']}   {g.headers['Result']}"
                    for i, g in enumerate(games)
                ]
                chosen, ok = QInputDialog.getItem(
                    self, "Select game", "Game", names, 0, False
                )
                if not ok:
                    return
                game = games[names.index(chosen)]
            side = side_for(game, self.player)
            if side is None:
                choice, ok = QInputDialog.getItem(
                    self, "Orientation", "Play as", ["White", "Black"], 0, False
                )
                if not ok:
                    return
                side = choice == "White"

            async def prepare(emit):
                review = await asyncio.to_thread(Review, game, side)
                if record and record.get("time_class"):
                    review.control = (
                        record["time_class"].title() + "  " + review.control
                    )
                emit("review", review)

            self.run("Preparing replay…", prepare)
        elif kind == "review":
            self.status.setText("Ready")
            self.opened.emit(value)
