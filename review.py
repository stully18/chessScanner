import io
from dataclasses import dataclass

import chess
import chess.engine
import chess.pgn


def parse(text):
    stream = io.StringIO(text.lstrip("\ufeff"))
    games = []
    while (game := chess.pgn.read_game(stream)) is not None:
        if (
            game.errors
            or game.headers.variant() != chess.Board
            or game.headers.is_chess960()
        ):
            raise ValueError(f"Invalid or unsupported PGN in game {len(games) + 1}.")
        if not game.board().is_valid() or (
            not game.variations and not game.headers.get("FEN")
        ):
            raise ValueError("No valid game found.")
        if any(not m for m in game.mainline_moves()):
            raise ValueError("Null move in game.")
        games.append(game)
    if not games:
        raise ValueError("Empty PGN.")
    return games


def side_for(game, name):
    for color in (chess.WHITE, chess.BLACK):
        if (
            game.headers.get(chess.COLOR_NAMES[color].title(), "").lower()
            == name.lower()
        ):
            return color
    return None


class Review:
    def __init__(self, game, side):
        self.game, self.side = game, side
        b = game.board()
        self.positions = [b.copy()]
        self.moves = ["Start"]
        self.control = game.headers.get("TimeControl", "")
        base, _, increment = self.control.partition("+")
        initial = int(base) if base.isdecimal() and len(base) < 8 else None
        if initial is not None:
            self.control = f"{initial / 60:g}+{increment or '0'}"
        self.clocks = [{True: initial, False: initial}]
        for node in game.mainline():
            move = node.move
            self.clocks.append({**self.clocks[-1], b.turn: node.clock()})
            if b.is_game_over() or not b.is_legal(move):
                raise ValueError("Illegal move after game end.")
            self.moves.append(
                f"{b.fullmove_number}{'.' if b.turn else '...'} {b.san(move)}"
            )
            b.push(move)
            self.positions.append(b.copy())
        result = game.headers.get("Result", "*")
        if b.is_game_over() and result not in ("*", b.result()):
            raise ValueError("PGN result contradicts the final position.")
        self.result = b.result() if b.is_game_over() else result
        self.cursor = 0
        self.scores = {}
        self.verified = {}
        self.branch = None
        self.branch_score = None
        self.revision = 0
        self.labels = {}

    def vary(self, base, moves):
        b = base.copy()
        for move in moves:
            if not b.is_legal(move) or b.is_game_over():
                raise ValueError("Illegal variation.")
            b.push(move)
        self.branch = b
        self.branch_score = None
        self.revision += 1

    def seek(self, n):
        if 0 <= n < len(self.positions):
            self.cursor = n
            self.branch = None
            self.branch_score = None
            self.revision += 1

    def pair(self, n):
        return self.verified.get(n, (self.scores.get(n - 1), self.scores.get(n)))

    def update(self, n):
        best, played = self.pair(n)
        if n and best and played:
            self.labels[n] = classify(
                best, played, self.positions[n].peek(), self.positions[n - 1].turn
            )

    def jump(self, direction):
        points = [
            n
            for n, label in self.labels.items()
            if label in TURNS and (n - self.cursor) * direction > 0
        ]
        return min(points, key=lambda n: abs(n - self.cursor), default=None)


@dataclass
class Score:
    raw: chess.engine.PovScore
    depth: int = 0
    pv: tuple = ()
    wdl: chess.engine.PovWdl | None = None
    result: str = ""

    def expected(self, color):
        return (self.wdl or self.raw.wdl()).pov(color).expectation()

    def display(self):
        score = self.raw.white()
        if self.result:
            return self.result
        if score.is_mate():
            return f"{'White' if score.mate() > 0 else 'Black'} mates in {abs(score.mate())}"
        return f"{score.score() / 100:+.2f}"


def terminal(board):
    end = board.outcome()
    if end:
        score = chess.engine.Cp(0) if end.winner is None else chess.engine.Mate(0)
        return Score(chess.engine.PovScore(score, board.turn), result=end.result())


TURNS = {"Mistake", "Blunder", "Missed mate", "Allows mate", "Found mate"}


def classify(best, played, move, color):
    a, b = best.raw.pov(color), played.raw.pov(color)
    same = best.pv and best.pv[0] == move
    if not same and (a.mate() or 0) > 0 and (b.mate() or 0) <= 0:
        return "Missed mate"
    if b.is_mate() and b < chess.engine.Cp(0) and not a.is_mate():
        return "Allows mate"
    if (b.mate() or 0) > 0 and not a.is_mate():
        return "Found mate"
    if same:
        return "Best"
    loss = best.expected(color) - played.expected(color)
    if loss >= 0.30:
        return "Blunder"
    if loss >= 0.15:
        return "Mistake"
    if loss >= 0.06:
        return "Inaccuracy"
    return "Good"
