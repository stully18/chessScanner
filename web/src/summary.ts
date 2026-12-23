import type { Color } from 'chessops/types';

import { expected, type Grade, type Review, type Score, TURNS } from './review.ts';

/**
 * A player's winning chances against someone of their own level, from 0 to 1. The engine's own expected score
 * assumes near-perfect play, so it calls a game decided long before people do.
 */
function chances({ cp, mate, wdl }: Score, color: Color): number {
  const white = mate === null ? 1 / (1 + Math.exp(-0.0037 * cp!)) : mate > 0 || (!mate && wdl[0]) ? 1 : 0;
  return color === 'white' ? white : 1 - white;
}

/** How much the move that led to ply `n` lost by a measure. */
function lost(r: Review, n: number, measure: typeof chances): number | undefined {
  const { best, played } = r.pair(n);
  if (!best || !played) return;
  // Two searches of the same move can differ a little. That isn't the player's fault.
  if (best.pv[0] === r.positions[n].moves.at(-1)) return 0;
  const { turn } = r.positions[n - 1].pos;
  return Math.max(0, measure(best, turn) - measure(played, turn));
}

const plies = (r: Review, color: Color) =>
  [...r.positions.keys()].slice(1).filter((n) => r.positions[n - 1].pos.turn === color);

/**
 * How well a player's moves held on to their winning chances, from 0 to 100. Null without a scored move.
 *
 * The two constants were tuned on 93 public games that Chess.com had reviewed, for players of all levels. On 46
 * others the result was 5.6 points from Chess.com's on average.
 */
export function accuracy(r: Review, color: Color): number | null {
  const missed = plies(r, color)
    .map((n) => lost(r, n, chances))
    .filter((loss) => loss !== undefined)
    .map((loss) => 100 * (1 - Math.exp(-6.5 * loss)));
  // Squaring keeps a few bad moves from hiding among many easy ones.
  return missed.length ? 100 - Math.sqrt(missed.reduce((sum, miss) => sum + miss * miss, 0) / missed.length) : null;
}

/** The plies each grade was given to, per player, best grade first. */
export function graded(r: Review, grades: Grade[]) {
  const by = (color: Color, grade: Grade) => plies(r, color).filter((n) => r.labels.get(n) === grade);
  return grades.map((grade) => ({ grade, white: by('white', grade), black: by('black', grade) }));
}

const MOMENTS = 5;
/** The least a move must change the expected score to be a key moment. A Mistake costs this much. */
const SWING = 0.15;

/** The plies that decided the game, in order: Brilliant moves, then the costliest verified turning points. */
export function moments(r: Review): number[] {
  return [...r.verified.keys()]
    .filter((n) => TURNS.has(r.labels.get(n)!))
    .map((n) => ({ n, size: r.brilliant.has(n) ? 2 : lost(r, n, expected)! }))
    .filter(({ size }) => size >= SWING)
    .sort((a, b) => b.size - a.size || a.n - b.n)
    .slice(0, MOMENTS)
    .map(({ n }) => n)
    .sort((a, b) => a - b);
}
