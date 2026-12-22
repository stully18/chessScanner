import { castlingSide, normalizeMove, type Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { type Game, parsePgn, type PgnNodeData, startingPosition } from 'chessops/pgn';
import { makeSan, parseSan } from 'chessops/san';
import type { Color, Move } from 'chessops/types';
import { makeSquare, makeUci, parseUci } from 'chessops/util';

export type PgnGame = Game<PgnNodeData>;

/** A position with the history the engine and the repetition rule need. */
export interface Ply {
  pos: Position;
  /** Starting FEN of the game or variation. */
  start: string;
  /** Moves from `start`, in standard UCI (castling is e1g1, not e1h1). */
  moves: string[];
  /** Repetition key of every position reached so far, this one last. */
  keys: string[];
}

/** An evaluation. Every number is from White's side. */
export interface Score {
  cp: number | null;
  mate: number | null;
  /** White's wins, draws and losses per 1000 games. */
  wdl: [number, number, number];
  depth: number;
  pv: string[];
  /** Set when the game is over in this position. */
  result?: '1-0' | '0-1' | '1/2-1/2';
}

export type Grade =
  | 'Best'
  | 'Good'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Blunder'
  | 'Missed mate'
  | 'Allows mate'
  | 'Found mate';

export const TURNS: ReadonlySet<Grade> = new Set<Grade>([
  'Mistake',
  'Blunder',
  'Missed mate',
  'Allows mate',
  'Found mate',
]);

/** chessops writes castling as king takes rook. Engines expect the king's destination. */
export function toUci(pos: Position, move: Move): string {
  const side = castlingSide(pos, move);
  if (!side || !('from' in move)) return makeUci(move);
  return makeSquare(move.from) + (side === 'h' ? 'g' : 'c') + makeSquare(move.from)[1];
}

export function fromUci(pos: Position, uci: string): Move | undefined {
  const move = parseUci(uci);
  return move && normalizeMove(pos, move);
}

const repetitionKey = (pos: Position) => makeFen(pos.toSetup(), { epd: true });

export function first(pos: Position): Ply {
  return { pos, start: makeFen(pos.toSetup()), moves: [], keys: [repetitionKey(pos)] };
}

export function play(ply: Ply, move: Move): Ply {
  if (!ply.pos.isLegal(move) || terminal(ply)) throw new Error('Illegal move.');
  const pos = ply.pos.clone();
  pos.play(move);
  return {
    pos,
    start: ply.start,
    moves: [...ply.moves, toUci(ply.pos, move)],
    keys: [...ply.keys, repetitionKey(pos)],
  };
}

export function parse(text: string): PgnGame[] {
  const games = parsePgn(text.replace(/^\uFEFF/, ''));
  if (!games.length) throw new Error('Empty PGN.');
  return games;
}

export interface Line {
  positions: Ply[];
  /** Numbered SAN, with "Start" at index 0. */
  moves: string[];
}

export function mainline(game: PgnGame): Line {
  const start = startingPosition(game.headers);
  if (start.isErr || start.value.rules !== 'chess') throw new Error('Unsupported starting position.');
  const positions = [first(start.value)];
  const moves = ['Start'];
  for (const { san } of game.moves.mainline()) {
    const before = positions[positions.length - 1];
    const move = parseSan(before.pos, san);
    if (!move) throw new Error(`Illegal move ${san} at ply ${moves.length}.`);
    const { fullmoves, turn } = before.pos;
    moves.push(`${fullmoves}${turn === 'white' ? '.' : '...'} ${makeSan(before.pos, move)}`);
    positions.push(play(before, move));
  }
  if (moves.length === 1) throw new Error('No moves found in this PGN.');
  return { positions, moves };
}

/** The final score when the rules end the game here, otherwise undefined. */
export function terminal({ pos, keys }: Ply): Score | undefined {
  const over = { depth: 0, pv: [] };
  if (pos.isCheckmate()) {
    return pos.turn === 'black'
      ? { ...over, cp: null, mate: 0, wdl: [1000, 0, 0], result: '1-0' }
      : { ...over, cp: null, mate: 0, wdl: [0, 0, 1000], result: '0-1' };
  }
  const key = keys[keys.length - 1];
  if (
    pos.isStalemate() ||
    pos.isInsufficientMaterial() ||
    pos.halfmoves >= 150 ||
    keys.filter((k) => k === key).length >= 5
  ) {
    return { ...over, cp: 0, mate: null, wdl: [0, 1000, 0], result: '1/2-1/2' };
  }
}

export function expected({ wdl: [win, draw, loss] }: Score, color: Color): number {
  return ((color === 'white' ? win : loss) + draw / 2) / 1000;
}

export function display(score: Score): string {
  if (score.result) return score.result;
  if (score.mate !== null) return `${score.mate > 0 ? 'White' : 'Black'} mates in ${Math.abs(score.mate)}`;
  const pawns = score.cp! / 100;
  return (pawns < 0 ? '−' : '+') + Math.abs(pawns).toFixed(2);
}

/** Grades `move` by `color`, given the best score before it and the score after playing it. */
export function classify(best: Score, played: Score, move: string, color: Color): Grade {
  // Several moves can give checkmate. Playing any of them is best.
  if (played.result && played.mate !== null) return 'Best';
  const sign = color === 'white' ? 1 : -1;
  const before = (best.mate ?? 0) * sign;
  const after = (played.mate ?? 0) * sign;
  const same = best.pv[0] === move;
  if (!same && before > 0 && after <= 0) return 'Missed mate';
  if (after < 0 && best.mate === null) return 'Allows mate';
  if (after > 0 && best.mate === null) return 'Found mate';
  if (same) return 'Best';
  const loss = expected(best, color) - expected(played, color);
  if (loss >= 0.3) return 'Blunder';
  if (loss >= 0.15) return 'Mistake';
  if (loss >= 0.06) return 'Inaccuracy';
  return 'Good';
}
