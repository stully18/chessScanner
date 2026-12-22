"""Writes tests/parity.json: what the Windows app's review.py says about games and scores.

Run from the repository root with its Python environment: python web/scripts/parity.py
"""

import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import chess  # noqa: E402
import chess.engine as e  # noqa: E402

from review import Review, Score, classify, parse  # noqa: E402

PGNS = [g["pgn"] for g in json.loads((ROOT / "tests/month.json").read_text())["games"] if g.get("pgn")]
FEN = '[FEN "{}"]\n\n{}'
PGNS += [
    "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0",
    "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 0-1",
    "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# *",
    "1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# a6 1-0",
    "1. e4 a6 2. e5 d5 3. exd6 *\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O *",
    "1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. 0-0 *",
    "\ufeff1. d4 d5 2. Bf4 Nc6 3. Nc3 Bf5 4. Qd2 Qd7 5. O-O-O O-O-O 1/2-1/2",
    "1. e4 (1. d4 d5 (1... Nf6 2. c4)) 1... e5 *",
    "1. e4 (1. d5) 1... e5 *",
    "1. e4 (1. d4 -- 2. e4) 1... e5 *",
    "1. e4 -- 2. d4 *",
    "1. e5 *",
    "invalid",
    "",
    '[White "A"]\n\n*',
    '[Variant "Crazyhouse"]\n\n1. e4 *',
    '[Variant "Chess960"]\n\n1. e4 *',
    '[Variant "Standard"]\n\n1. e4 *',
    '[Variant "From Position"]\n[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n1. a8=N *',
    FEN.format("7k/P7/8/8/8/8/8/K7 w - - 0 1", "1. a8=Q+ *"),
    FEN.format("7k/P7/8/8/8/8/8/K7 w - - 0 1", "1. a8 *"),
    FEN.format("7k/P7/8/8/8/8/8/K7 w - - 0 1", "*"),
    FEN.format("8/8/8/8/8/8/8/K7 w - - 0 1", "1. Ka2 *"),
    FEN.format("not a position", "1. e4 *"),
    FEN.format("7k/8/6K1/8/8/8/8/5Q2 w - - 0 1", "1. Qf7 1/2-1/2"),
    FEN.format("7k/8/6K1/8/8/8/8/5Q2 w - - 0 1", "1. Qf7 1-0"),
    FEN.format("8/8/8/4k3/8/8/4Kp2/8 w - - 0 1", "1. Kxf2 Kd5 *"),
    FEN.format("8/8/8/4k3/8/8/4Kp2/8 b - - 148 90", "90... f1=Q+ *"),
    FEN.format("8/8/4k3/8/8/4K3/8/R7 w - - 149 90", "90. Ra2 Ke7 *"),
    FEN.format("8/8/4k3/8/8/4K3/8/R7 w - - 99 90", "90. Ra2 Ke7 *"),
    "1. Nf3 Nf6 2. Ng1 Ng8 " * 4 + "*",
    "1. Nf3 Nf6 2. Ng1 Ng8 " * 4 + "3. e4 *",
    *(f'[TimeControl "{t}"]\n\n1. e4 {{[%clk 0:01:02.5]}} e5 {{hi}} {{[%clk 1:00:00]}} 2. d4 *'
      for t in ("600", "180+2", "90", "20", "1/86400", "-", "123456789", "600+")),
]


def game(text):
    try:
        reviews = [Review(g, True) for g in parse(text)]
    except ValueError:
        return {"pgn": text, "reviews": None}
    return {
        "pgn": text,
        "reviews": [
            {
                "moves": r.moves,
                "uci": [m.uci() for m in r.positions[-1].move_stack],
                "fens": [b.fen(en_passant="legal") for b in r.positions],
                "control": r.control,
                "clocks": [[c[True], c[False]] for c in r.clocks],
                "result": r.result,
            }
            for r in reviews
        ],
    }


def score(rng, pv):
    if rng.random() < 0.35:
        mate = rng.choice([-9, -2, -1, 1, 2, 9])
        raw, wdl = e.Mate(mate), (1000, 0, 0) if mate > 0 else (0, 0, 1000)
    else:
        win = rng.randint(0, 1000)
        draw = rng.randint(0, 1000 - win)
        raw, wdl = e.Cp(rng.randint(-900, 900)), (win, draw, 1000 - win - draw)
    s = Score(e.PovScore(raw, chess.WHITE), 1, pv, e.PovWdl(e.Wdl(*wdl), chess.WHITE))
    return s, {"cp": raw.score(), "mate": raw.mate(), "wdl": wdl, "depth": 1, "pv": [m.uci() for m in pv]}


def grades(count):
    rng = random.Random(19)
    move, other = chess.Move.from_uci("e2e4"), chess.Move.from_uci("d2d4")
    for _ in range(count):
        color = rng.random() < 0.5
        best, a = score(rng, (rng.choice([move, other, other]),))
        played, b = score(rng, ())
        # Most random pairs are far apart. Bring half of them near a cutoff.
        if rng.random() < 0.5 and a["mate"] is None and b["mate"] is None:
            loss = rng.choice([60, 150, 300]) + rng.choice([-1, 0, 1])
            before = rng.randint(loss, 1000)
            sides = [(before, 0, 1000 - before), (before - loss, 0, 1000 - before + loss)]
            if not color:
                sides = [s[::-1] for s in sides]
            for s, j, wdl in zip((best, played), (a, b), sides):
                s.wdl, j["wdl"] = e.PovWdl(e.Wdl(*wdl), chess.WHITE), wdl
        yield [a, b, "white" if color else "black", classify(best, played, move, color)]


out = {"games": [game(p) for p in PGNS], "grades": list(grades(600))}
Path(__file__).parents[1].joinpath("tests/parity.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
print(len(PGNS), "games,", sum(g["reviews"] is None for g in out["games"]), "rejected")
