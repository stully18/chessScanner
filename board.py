import chess
import chess.svg
from PySide6.QtCore import QPointF, QRectF, Qt, QVariantAnimation, Signal
from PySide6.QtGui import QColor, QFont, QPainter, QPen, QPolygonF
from PySide6.QtSvg import QSvgRenderer
from PySide6.QtWidgets import QInputDialog, QWidget


class Board(QWidget):
    moved = Signal(object)

    def __init__(self):
        super().__init__()
        self.setMinimumSize(320, 320)
        self.pieces = {
            p: QSvgRenderer(chess.svg.piece(p).encode())
            for p in chess.PIECE_SYMBOLS[1:]
            for p in (chess.Piece.from_symbol(p), chess.Piece.from_symbol(p.upper()))
        }
        self.board = chess.Board()
        self.side = True
        self.selected = self.drag = self.arrow = self.motion = None
        self.played = self.ghost = None
        self.white = self.old_white = 0.5
        self.anim = QVariantAnimation(self)
        self.anim.setDuration(125)
        self.anim.setStartValue(0.0)
        self.anim.setEndValue(1.0)
        self.anim.valueChanged.connect(lambda _: self.update())
        self.setAccessibleName("Chess board")

    def show_position(self, b, side, arrow, score, animate=False):
        if b is not self.board:
            self.old_white = self.white
            self.anim.stop()
            self.selected = self.drag = self.motion = None
            if animate:
                forward = b.ply() > self.board.ply()
                move = (b if forward else self.board).peek()
                self.motion = (
                    (move.from_square, move.to_square)
                    if forward
                    else (move.to_square, move.from_square)
                )
                self.anim.start()
        self.board, self.side, self.arrow = b, side, arrow
        self.white = score.expected(True) if score else 0.5
        self.setAccessibleDescription(b.fen())
        self.update()

    def geometry_values(self):
        s = min(self.width() - 24, self.height()) / 8
        return s, (self.width() - 8 * s + 24) / 2, (self.height() - 8 * s) / 2

    def rect_for(self, sq):
        s, x, y = self.geometry_values()
        i = sq if self.side else 63 - sq
        return QRectF(x + i % 8 * s, y + (7 - i // 8) * s, s, s)

    def square(self, pos):
        return next((i for i in chess.SQUARES if self.rect_for(i).contains(pos)), None)

    def paintEvent(self, event):
        p = QPainter(self)
        s, x, y = self.geometry_values()
        p.fillRect(QRectF(x - 23, y, 14, 8 * s), QColor("#202830"))
        fraction = self.white
        if self.anim.state() == QVariantAnimation.Running:
            fraction = (
                self.old_white
                + (self.white - self.old_white) * self.anim.currentValue()
            )
        h = 8 * s * fraction
        p.fillRect(
            QRectF(x - 23, y + 8 * s - h if self.side else y, 14, h), QColor("#fafafa")
        )
        p.setFont(QFont("Segoe UI", max(7, int(s * 0.13)), QFont.Weight.Bold))
        last = self.board.peek() if self.board.move_stack else None
        targets = {
            m.to_square
            for m in self.board.legal_moves
            if m.from_square == self.selected
        }
        for sq in chess.SQUARES:
            r = self.rect_for(sq)
            dark = (sq % 8 + sq // 8) % 2 == 0
            color = "#4E7466" if dark else "#DCE5DE"
            if last and sq in (last.from_square, last.to_square):
                color = "#A3C962" if dark else "#C5DC93"
            p.fillRect(r, QColor("#ffcb68" if self.selected == sq else color))
            p.setPen(QColor("#f6fff0" if dark else "#346155"))
            name = chess.square_name(sq)
            if r.left() == x:
                p.drawText(r.adjusted(2, 0, 0, 0), Qt.AlignLeft | Qt.AlignTop, name[1])
            if abs(r.bottom() - y - 8 * s) < 1:
                p.drawText(
                    r.adjusted(0, 0, -2, 0), Qt.AlignRight | Qt.AlignBottom, name[0]
                )
        p.setRenderHint(QPainter.Antialiasing)
        moving = self.motion if self.anim.state() == QVariantAnimation.Running else None
        for sq, piece in self.board.piece_map().items():
            r = self.rect_for(sq)
            if moving and sq == moving[1]:
                r.moveCenter(
                    r.center()
                    + (self.rect_for(moving[0]).center() - r.center())
                    * (1 - self.anim.currentValue())
                )
            if self.drag and self.selected == sq:
                continue
            self.pieces[piece].render(
                p, r.adjusted(s * 0.06, s * 0.06, -s * 0.06, -s * 0.06)
            )
        p.setPen(Qt.NoPen)
        if self.ghost:
            sq, piece = self.ghost
            r = self.rect_for(sq)
            p.setBrush(QColor(20, 184, 166, 90))
            p.drawRoundedRect(r.adjusted(3, 3, -3, -3), s * 0.12, s * 0.12)
            p.setOpacity(0.6)
            self.pieces[piece].render(
                p, r.adjusted(s * 0.1, s * 0.1, -s * 0.1, -s * 0.1)
            )
            p.setOpacity(1)
        p.setBrush(QColor(18, 59, 50, 110))
        for sq in targets:
            p.drawEllipse(self.rect_for(sq).center(), s * 0.15, s * 0.15)
        if self.drag:
            self.pieces[self.board.piece_at(self.selected)].render(
                p, QRectF(self.drag.x() - s / 2, self.drag.y() - s / 2, s, s)
            )
        for move, color in [(self.played, "#F87171"), (self.arrow, "#14B8A6")]:
            if not move:
                continue
            a, b = [
                self.rect_for(i).center() for i in (move.from_square, move.to_square)
            ]
            v = b - a
            u = v / (v.x() ** 2 + v.y() ** 2) ** 0.5 * s * 0.38
            normal = QPointF(-u.y(), u.x()) * 0.6
            c = QColor(color)
            p.setPen(QPen(c, s * 0.14))
            p.drawLine(a, b - u * 0.8)
            p.setPen(Qt.NoPen)
            p.setBrush(c)
            p.drawPolygon(QPolygonF([b, b - u + normal, b - u - normal]))
        p.end()

    def mousePressEvent(self, event):
        sq = self.square(event.position())
        if sq is None or self.board.is_game_over():
            return
        if self.board.color_at(sq) == self.board.turn:
            self.selected = sq
        self.update()

    def mouseMoveEvent(self, event):
        if self.selected is not None:
            self.drag = event.position()
            self.update()

    def mouseReleaseEvent(self, event):
        sq = self.square(event.position())
        self.drag = None
        self.update()
        if sq == self.selected or self.selected is None:
            return
        moves = [
            m
            for m in self.board.legal_moves
            if m.from_square == self.selected and m.to_square == sq
        ]
        self.selected = None
        if len(moves) > 1:
            name, ok = QInputDialog.getItem(
                self,
                "Promotion",
                "Promote to",
                [chess.piece_name(m.promotion) for m in moves],
                0,
                False,
            )
            if not ok:
                return
            moves = [m for m in moves if chess.piece_name(m.promotion) == name]
        if moves:
            self.moved.emit(moves[0])
