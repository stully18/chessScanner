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
  title: string;
  /** The player's color. */
  side: Color;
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

/** Throws unless the response holds a position and a legal line from it. */
function decode(data: unknown, title: string): Puzzle {
  const { fen, solution, rating } = (data as { puzzle: Record<string, unknown> }).puzzle;
  if (typeof fen !== 'string' || !Array.isArray(solution) || !solution.length || !Number.isInteger(rating)) {
    throw new Error('Malformed puzzle.');
  }
  const ply = first(Chess.fromSetup(parseFen(fen).unwrap()).unwrap());
  let end = ply;
  for (const uci of solution) end = advance(end, String(uci));
  return { title: `${title} · Rating ${rating}`, side: ply.pos.turn, ply, solution: end.moves, index: 0 };
}

/** The puzzle after the player's move and the opponent's reply, or null if the move is wrong. */
export function attempt(puzzle: Puzzle, uci: string): Puzzle | null {
  const { ply, solution } = puzzle;
  let { index } = puzzle;
  const move = fromUci(ply.pos, uci);
  if (!move || toUci(ply.pos, move) !== solution[index]) return null;
  let next = advance(ply, solution[index++]);
  if (index < solution.length) next = advance(next, solution[index++]);
  return { ...puzzle, ply: next, index };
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
      return decode(await response.json(), difficulty ? `Random puzzle · ${difficulty}` : 'Daily puzzle');
    } catch {
      throw new Error(FAILED);
    }
  }
}
