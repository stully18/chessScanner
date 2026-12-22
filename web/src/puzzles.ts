/** Lichess training puzzles. */

import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import type { Color } from 'chessops/types';

import { first, fromUci, type Ply, toUci } from './review.ts';

export const DIFFICULTIES = ['Easiest', 'Easier', 'Normal', 'Harder', 'Hardest'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

const LIMITED = 'Lichess is limiting requests. Try again in a minute.';
const FAILED = 'Could not load a puzzle from Lichess. Try again.';

export interface Puzzle {
  id: string;
  /** What was asked for. Null for the daily puzzle. */
  difficulty: Difficulty | null;
  rating: number;
  /** What the puzzle trains, such as "Fork", if Lichess says. It gives the answer away. */
  theme?: string;
  /** The player's color. */
  side: Color;
  /** The position it opens with. */
  start: Ply;
  ply: Ply;
  /** Every move of the line, the player's and the opponent's, in standard UCI. */
  solution: string[];
  /** Moves of the solution already played. */
  index: number;
}

function advance(ply: Ply, uci: string): Ply {
  const move = fromUci(ply.pos, uci);
  if (!move || !ply.pos.isLegal(move)) throw new Error('Illegal move.');
  const pos = ply.pos.clone();
  pos.play(move);
  return {
    pos,
    start: ply.start,
    moves: [...ply.moves, toUci(ply.pos, move)],
    keys: [...ply.keys, makeFen(pos.toSetup(), { epd: true })],
  };
}

/** Lichess themes that describe the game or the length of the line, not the idea. */
const GENERIC = new Set(
  `advantage crushing equality long short veryLong oneMove opening middlegame endgame master masterVsMaster superGM mate mix`.split(' '),
);

/** Turns the first telling theme, such as "mateIn2", into words. */
function theme(themes: unknown): string | undefined {
  if (!Array.isArray(themes)) return;
  const found = themes.find((name) => typeof name === 'string' && !GENERIC.has(name));
  const words = found?.replace(/([a-z])([A-Z\d])/g, '$1 $2').toLowerCase();
  return words && words[0].toUpperCase() + words.slice(1);
}

/** Throws unless the response holds a position and a legal line from it. */
function decode(data: unknown, difficulty: Difficulty | null): Puzzle {
  const { id, fen, solution, rating, themes } = (data as { puzzle: Record<string, unknown> }).puzzle;
  if (typeof fen !== 'string' || !Array.isArray(solution) || !solution.length || !Number.isInteger(rating)) {
    throw new Error('Malformed puzzle.');
  }
  const ply = first(Chess.fromSetup(parseFen(fen).unwrap()).unwrap());
  let end = ply;
  for (const uci of solution) end = advance(end, String(uci));
  return {
    id: typeof id === 'string' ? id : fen,
    difficulty,
    rating: rating as number,
    theme: theme(themes),
    side: ply.pos.turn,
    start: ply,
    ply,
    solution: end.moves,
    index: 0,
  };
}

/** The puzzle after the next move of its solution. */
export function step(puzzle: Puzzle): Puzzle {
  return { ...puzzle, ply: advance(puzzle.ply, puzzle.solution[puzzle.index]), index: puzzle.index + 1 };
}

export const restart = (puzzle: Puzzle): Puzzle => ({ ...puzzle, ply: puzzle.start, index: 0 });
export const finished = ({ index, solution }: Puzzle) => index === solution.length;

/** The puzzle after the player's move and the opponent's reply, or null if the move is wrong. */
export function attempt(puzzle: Puzzle, uci: string): Puzzle | null {
  const { ply, solution, index } = puzzle;
  const move = fromUci(ply.pos, uci);
  if (!move || toUci(ply.pos, move) !== solution[index]) return null;
  const next = step(puzzle);
  return finished(next) ? next : step(next);
}

/** Puzzle results since the site was opened. */
export interface Session {
  /** Puzzles the player finished, with or without help on the way. */
  solved: number;
  /** Puzzles solved, or missed at least once. */
  tried: number;
  /** Solved with no wrong move, hint or solution. */
  clean: number;
  /** Clean solves in a row. */
  streak: number;
  /** Puzzles already counted. A closed one can't change the counts anymore. */
  seen: ReadonlyMap<string, 'missed' | 'closed'>;
}

export const NEW_SESSION: Session = { solved: 0, tried: 0, clean: 0, streak: 0, seen: new Map() };

/** Counts a puzzle once: a `miss` is a wrong move or a hint, and `shown` means its solution was played. */
export function record(session: Session, id: string, event: 'miss' | 'shown' | 'solved'): Session {
  const before = session.seen.get(id);
  if (before === 'closed' || (before && event === 'miss')) return session;
  const solved = Number(event === 'solved');
  const fresh = !before;
  return {
    solved: session.solved + solved,
    tried: session.tried + Number(fresh),
    clean: session.clean + (fresh ? solved : 0),
    streak: fresh ? (solved ? session.streak + 1 : 0) : session.streak,
    seen: new Map(session.seen).set(id, event === 'miss' ? 'missed' : 'closed'),
  };
}

export class Lichess {
  private request: typeof fetch;
  private queue: Promise<unknown> = Promise.resolve();
  private resume = 0;

  constructor(request: typeof fetch = (...args) => fetch(...args)) {
    this.request = request;
  }

  /** The daily puzzle, or a random one of the given difficulty. Requests run one at a time. */
  puzzle(difficulty: Difficulty | null, signal?: AbortSignal): Promise<Puzzle> {
    const result = this.queue.then(() => this.load(difficulty, signal));
    this.queue = result.catch(() => {});
    return result;
  }

  private async load(difficulty: Difficulty | null, signal?: AbortSignal): Promise<Puzzle> {
    signal?.throwIfAborted();
    if (Date.now() < this.resume) throw new Error(LIMITED);
    const endpoint = difficulty ? `next?difficulty=${difficulty.toLowerCase()}` : 'daily';
    let response: Response;
    try {
      const timeout = AbortSignal.timeout(10_000);
      // No custom headers: they would need a CORS preflight.
      response = await this.request(`https://lichess.org/api/puzzle/${endpoint}`, {
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new Error(FAILED);
    }
    if (response.status === 429) {
      this.resume = Date.now() + 60_000;
      throw new Error(LIMITED);
    }
    try {
      if (!response.ok) throw new Error();
      return decode(await response.json(), difficulty);
    } catch {
      throw new Error(FAILED);
    }
  }
}
