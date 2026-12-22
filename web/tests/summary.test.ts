import { describe, expect, it } from 'vitest';

import { parse, Review, type Score } from '../src/review.ts';
import { accuracy, graded, moments } from '../src/summary.ts';

/** A score by White's expected result, from 0 to 1. */
const at = (white: number, pv: string[] = []): Score => ({
  cp: Math.max(-1500, Math.min(1500, Math.round(Math.log(white / (1 - white)) / 0.0037))),
  mate: null,
  wdl: [white * 1000, 0, (1 - white) * 1000],
  depth: 10,
  pv,
});
const mate = (moves: number): Score => ({ cp: null, mate: moves, wdl: moves > 0 ? [1000, 0, 0] : [0, 0, 1000], depth: 10, pv: [] });

/** Scores every position of a game, and gives every move its deeper check. */
function review(moves: string, scores: (number | Score)[]) {
  const r = new Review(parse(`${moves} *`)[0], 'white');
  expect(scores).toHaveLength(r.positions.length);
  scores.forEach((score, n) => r.score(n, typeof score === 'number' ? at(score) : score));
  for (let n = 1; n < scores.length; n++) r.verify(n, { best: r.scores.get(n - 1)!, played: r.scores.get(n)! });
  return r;
}
const GAME = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6';
const level = [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];

describe('accuracy', () => {
  it('is 100 when nothing was lost, and unknown without a move', () => {
    const r = review(GAME, level);
    expect(accuracy(r, 'white')).toBeCloseTo(100);
    expect(accuracy(r, 'black')).toBeCloseTo(100);
    expect(accuracy(review('1. e4', [0.5, 0.5]), 'black')).toBeNull();
    expect(accuracy(new Review(parse('1. e4 *')[0], 'white'), 'white')).toBeNull();
  });

  it('charges a mistake to the player who made it, whichever side that is', () => {
    const white = review(GAME, [0.5, 0.5, 0.5, 0.2, 0.2, 0.2, 0.2, 0.2, 0.2]);
    expect(accuracy(white, 'white')!).toBeLessThan(90);
    expect(accuracy(white, 'black')).toBeCloseTo(100);
    const black = review(GAME, [0.5, 0.5, 0.5, 0.5, 0.8, 0.8, 0.8, 0.8, 0.8]);
    expect(accuracy(black, 'white')).toBeCloseTo(100);
    expect(accuracy(black, 'black')!).toBeLessThan(90);
  });

  it('falls further for a bigger loss, and stays between 0 and 100', () => {
    const drop = (to: number) => accuracy(review(GAME, [0.5, to, to, to, to, to, to, to, to]), 'white')!;
    expect(drop(0.45)).toBeGreaterThan(drop(0.3));
    expect(drop(0.3)).toBeGreaterThan(drop(0));
    const swings = accuracy(review(GAME, [1, 0, 1, 0, 1, 0, 1, 0, 1]), 'white')!;
    expect(swings).toBeGreaterThanOrEqual(0);
    expect(swings).toBeLessThan(20);
  });

  it('charges nothing for a gain, for the first choice, or in a lost position', () => {
    expect(accuracy(review('1. e4 e5', [0.5, 0.6, 0.6]), 'white')).toBeCloseTo(100);
    // The deeper look after the move disagrees, but there was nothing better to play.
    expect(accuracy(review('1. e4 e5', [at(0.5, ['e2e4']), 0.4, 0.4]), 'white')).toBeCloseTo(100);
    expect(accuracy(review('1. e4 e5', [0, 0, 0]), 'white')).toBeCloseTo(100);
  });

  it('counts allowing mate, and works from a custom start with Black to move', () => {
    const r = review('[FEN "4k3/8/8/8/8/8/4P3/4K3 b - - 0 1"]\n\n1... Kd7 2. e4', [0.5, mate(3), mate(2)]);
    expect(accuracy(r, 'black')!).toBeLessThan(30);
    expect(accuracy(r, 'white')).toBeCloseTo(100);
  });
});

it('keeps one blunder from hiding among good moves', () => {
  const r = review(GAME, [0.5, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]);
  // A plain average of one bad move in four would be above 75.
  expect(accuracy(r, 'white')!).toBeLessThan(60);
});

it('lists the moves that earned each grade', () => {
  const r = review(GAME, [0.5, 0.5, 0.5, 0.4, 0.4, 0.4, 0.8, 0.8, 0.8]);
  expect(graded(r, ['Inaccuracy', 'Blunder', 'Mistake'])).toEqual([
    { grade: 'Inaccuracy', white: [3], black: [] },
    { grade: 'Blunder', white: [], black: [6] },
    { grade: 'Mistake', white: [], black: [] },
  ]);
});

describe('key moments', () => {
  it('keeps the five largest swings in game order', () => {
    const r = review(GAME, [0.8, 0.5, 0.9, 0.4, 0.95, 0.75, 0.95, 0.4, 0.6]);
    expect(moments(r)).toEqual([1, 2, 3, 4, 7]);
  });

  it('puts a Brilliant move ahead of any swing', () => {
    const r = review(GAME, [0.8, 0.5, 0.9, 0.4, 0.95, 0.75, 0.95, 0.4, 0.4]);
    r.verify(8, { best: at(0.4), played: at(0.4) }, true);
    expect(moments(r)).toEqual([2, 3, 4, 7, 8]);
  });

  it('leaves out small swings, unconfirmed grades and a mate missed in a won position', () => {
    expect(moments(review(GAME, level))).toEqual([]);
    const missed = review('1. e4 e5', [mate(4), 0.99, 0.99]);
    expect(missed.labels.get(1)).toBe('Missed mate');
    expect(moments(missed)).toEqual([]);
    const pending = new Review(parse('1. e4 *')[0], 'white');
    pending.score(0, at(0.5));
    pending.score(1, at(0.1));
    expect(pending.labels.get(1)).toBe('Blunder');
    expect(moments(pending)).toEqual([]);
  });
});
