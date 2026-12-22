import type { Color } from 'chessops/types';

import { expected, type Grade, type Review, TURNS } from './review.ts';

/** How much of the expected score the move that led to ply `n` lost. */
function lost(r: Review, n: number): number | undefined {
  const { best, played } = r.pair(n);
  if (!best || !played) return;
  // Two searches of the same move can differ a little. That isn't the player's fault.
  if (best.pv[0] === r.positions[n].moves.at(-1)) return 0;
  const { turn } = r.positions[n - 1].pos;
  return Math.max(0, expected(best, turn) - expected(played, turn));
}

const plies = (r: Review, color: Color) =>
  [...r.positions.keys()].slice(1).filter((n) => r.positions[n - 1].pos.turn === color);

/** How well a player's moves held on to their expected score, from 0 to 100. Null without a scored move. */
export function accuracy(r: Review, color: Color): number | null {
  const kept = plies(r, color)
    .map((n) => lost(r, n))
    .filter((loss) => loss !== undefined)
    .map((loss) => 100 * Math.exp(-4 * loss));
  return kept.length ? kept.reduce((sum, value) => sum + value, 0) / kept.length : null;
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
    .map((n) => ({ n, size: r.brilliant.has(n) ? 2 : lost(r, n)! }))
    .filter(({ size }) => size >= SWING)
    .sort((a, b) => b.size - a.size || a.n - b.n)
    .slice(0, MOMENTS)
    .map(({ n }) => n)
    .sort((a, b) => a - b);
}
