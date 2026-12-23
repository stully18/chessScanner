import { castlingSide, Chess, normalizeMove, type Position } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { type Game, parseComment, parsePgn, type PgnNodeData, startingPosition } from 'chessops/pgn';
import { makeSan, makeSanVariation, parseSan } from 'chessops/san';
import type { Color, Move } from 'chessops/types';
import { makeSquare, makeUci, parseUci } from 'chessops/util';

import type { Openings } from './openings.ts';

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
  | 'Brilliant'
  | 'Best'
  | 'Book'
  | 'Good'
  | 'Inaccuracy'
  | 'Mistake'
  | 'Blunder'
  | 'Missed mate'
  | 'Allows mate'
  | 'Found mate';

export const TURNS: ReadonlySet<Grade> = new Set<Grade>([
  'Brilliant',
  'Mistake',
  'Blunder',
  'Missed mate',
  'Allows mate',
  'Found mate',
]);

/** The grades an opening move gives up for Book. A known opening can still be a bad one, so mistakes stay. */
const BOOKISH: ReadonlySet<Grade> = new Set<Grade>(['Best', 'Good', 'Inaccuracy']);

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

export const repetitionKey = (pos: Position) => makeFen(pos.toSetup(), { epd: true });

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

/** The starting position, for standard chess only. */
function opening(game: PgnGame): Position {
  // chessops reads Chess960 as standard chess, but its castling needs different engine moves.
  const variant = game.headers.get('Variant')?.toLowerCase() ?? '';
  const start = startingPosition(game.headers);
  if (/960|fischer/.test(variant) || start.isErr || start.value.rules !== 'chess') {
    throw new Error('Unsupported starting position.');
  }
  const { castles } = start.value;
  for (const [king, a, h] of [[4, 0, 7], [60, 56, 63]]) {
    const rooks = [...castles.castlingRights].filter((rook) => rook >> 3 === king >> 3);
    if (rooks.length && (!start.value.board.king.has(king) || rooks.some((rook) => rook !== a && rook !== h))) {
      throw new Error('Unsupported starting position.');
    }
  }
  return start.value;
}

/** How chessops tokenizes the null moves `--`, `Z0`, `@@@@` and `0000`. */
const NULL_MOVES = new Set(['--', 'OOOO']);

/** Rejects illegal moves anywhere in the game, side variations included. */
function check(game: PgnGame) {
  const start = opening(game);
  if (!game.moves.children.length && !game.headers.get('FEN')) throw new Error('No moves found.');
  const stack = [{ node: game.moves, pos: start, main: true }];
  for (let at = stack.pop(); at; at = stack.pop()) {
    for (const [i, child] of at.node.children.entries()) {
      const main = at.main && i === 0;
      const { san } = child.data;
      const move = parseSan(at.pos, san);
      if (!move) {
        // A null move is allowed in a variation. Positions after it can't be replayed.
        if (!main && NULL_MOVES.has(san)) {
          child.data.san = '--';
          continue;
        }
        throw new Error(`Illegal move ${san}.`);
      }
      const pos = at.pos.clone();
      pos.play(move);
      stack.push({ node: child, pos, main });
    }
  }
}

/** Plays engine moves until the line ends or the game does. */
export function follow(from: Ply, line: string[]): { ply: Ply; moves: Move[] } {
  let ply = from;
  const moves: Move[] = [];
  for (const uci of line) {
    const move = fromUci(ply.pos, uci);
    if (!move || !ply.pos.isLegal(move) || terminal(ply)) break;
    ply = play(ply, move);
    moves.push(move);
  }
  return { ply, moves };
}

export const sanLine = (from: Ply, line: string[]) => makeSanVariation(from.pos, follow(from, line).moves);

export function parse(text: string): PgnGame[] {
  const games = parsePgn(text.replace(/^\uFEFF/, ''));
  if (!games.length) throw new Error('Empty PGN.');
  games.forEach((game, i) => {
    try {
      check(game);
    } catch (error) {
      throw new Error(`Invalid or unsupported PGN in game ${i + 1}. ${(error as Error).message}`);
    }
  });
  return games;
}

export function sideFor({ headers }: PgnGame, name: string): Color | null {
  const is = (header: string) => headers.get(header)?.toLowerCase() === name.toLowerCase();
  return is('White') ? 'white' : is('Black') ? 'black' : null;
}

/** Seconds left for each player. Null when the PGN doesn't say. */
export type Clocks = Record<Color, number | null>;

export interface Pair {
  best: Score;
  played: Score;
}

/** One opened game: its positions, the viewed position and the analysis so far. */
export class Review {
  readonly game: PgnGame;
  readonly side: Color;
  readonly positions: Ply[];
  /** Numbered SAN, with "Start" at index 0. */
  readonly moves = ['Start'];
  readonly clocks: Clocks[];
  /** The time control as shown, such as 10+5. */
  control: string;
  readonly result: string;
  cursor = 0;
  scores = new Map<number, Score>();
  verified = new Map<number, Pair>();
  /** Sound sacrifices, confirmed by the deeper check. */
  brilliant = new Set<number>();
  labels = new Map<number, Grade>();
  /** The opening's name at each ply. Empty until one is recognized. */
  openings: string[] = [];
  /** The last ply of known opening moves. */
  private book = 0;
  /** Whether every move has been analyzed and every deeper check is done. */
  complete = false;
  branch: Ply | null = null;
  /** The ply the variation starts from. */
  origin = 0;
  branchScore: Score | null = null;
  /** The engine's name and settings, once it has started. */
  settings = '';
  /** Changes with the viewed line, so late variation scores can be dropped. */
  revision = 0;

  constructor(game: PgnGame, side: Color) {
    this.game = game;
    this.side = side;
    const control = game.headers.get('TimeControl') ?? '';
    const [, base, increment] = /^(\d{1,7})(?:\+(.*))?$/.exec(control) ?? [];
    const initial = base ? Number(base) : null;
    this.control = initial === null ? control : `${Number((initial / 60).toPrecision(6))}+${increment || 0}`;
    this.clocks = [{ white: initial, black: initial }];
    let ply = first(opening(game));
    this.positions = [ply];
    for (const { san, comments = [] } of game.moves.mainline()) {
      const { fullmoves, turn } = ply.pos;
      const move = parseSan(ply.pos, san);
      if (!move) throw new Error(`Illegal move ${san}.`);
      if (terminal(ply)) throw new Error('Illegal move after game end.');
      const clock = comments.map((c) => parseComment(c).clock).find((c) => c !== undefined);
      this.clocks.push({ ...this.clocks.at(-1)!, [turn]: clock ?? null });
      this.moves.push(`${fullmoves}${turn === 'white' ? '.' : '...'} ${makeSan(ply.pos, move)}`);
      ply = play(ply, move);
      this.positions.push(ply);
    }
    const claimed = game.headers.get('Result') ?? '*';
    const actual = terminal(ply)?.result;
    if (actual && claimed !== '*' && claimed !== actual) {
      throw new Error('PGN result contradicts the final position.');
    }
    this.result = actual ?? claimed;
  }

  /** The move that led to ply `n`, without its number. */
  san(n: number): string {
    return this.moves[n].slice(this.moves[n].indexOf(' ') + 1);
  }

  private view(branch: Ply | null) {
    this.branch = branch;
    this.branchScore = null;
    this.revision++;
  }

  vary(branch: Ply, origin = this.origin) {
    this.origin = origin;
    this.view(branch);
  }

  seek(n: number) {
    if (n < 0 || n >= this.positions.length) return;
    this.cursor = n;
    this.view(null);
  }

  /** The best and played scores for the move that led to ply `n`. */
  pair(n: number): Partial<Pair> {
    return this.verified.get(n) ?? { best: this.scores.get(n - 1), played: this.scores.get(n) };
  }

  /** Stockfish's line after the move that led to ply `n`. A verified line starts with that move. */
  replies(n: number): string[] {
    const { played } = this.pair(n);
    return played?.pv.slice(this.verified.has(n) ? 1 : 0) ?? [];
  }

  /** Marks the opening moves, up to the last position the book knows. The list has gaps in some move orders. */
  recognize(book: Openings) {
    const keys = this.positions.map((ply) => ply.keys.at(-1)!);
    if (keys[0] !== repetitionKey(Chess.default())) return;
    this.book = keys.findLastIndex((key) => book.has(key));
    let name = '';
    this.openings = keys.map((key) => (name = book.get(key) || name));
    for (let n = 1; n <= this.book; n++) this.grade(n);
  }

  score(n: number, score: Score) {
    this.scores.set(n, score);
    this.grade(n);
    this.grade(n + 1);
  }

  verify(n: number, pair: Pair, brilliant = false) {
    this.verified.set(n, pair);
    if (brilliant) this.brilliant.add(n);
    this.grade(n);
  }

  private grade(n: number) {
    const { best, played } = this.pair(n);
    if (n < 1) return;
    // Checkmate is the end of the game, even when the book has it.
    const book = n <= this.book && !this.positions[n].pos.isCheckmate();
    if (!best || !played) {
      if (book) this.labels.set(n, 'Book');
      return;
    }
    const label = classify(best, played, this.positions[n].moves.at(-1)!, this.positions[n - 1].pos.turn);
    this.labels.set(n, this.brilliant.has(n) ? 'Brilliant' : book && BOOKISH.has(label) ? 'Book' : label);
  }

  /** The nearest turning point after (1) or before (-1) the viewed position. */
  jump(direction: 1 | -1): number | undefined {
    return [...this.labels]
      .filter(([n, label]) => TURNS.has(label) && (n - this.cursor) * direction > 0)
      .map(([n]) => n)
      .sort((a, b) => (a - b) * direction)[0];
  }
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
