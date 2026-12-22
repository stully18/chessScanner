import { makeFen } from 'chessops/fen';
import { expect, it } from 'vitest';

import { classify, type Grade, parse, Review, type Score } from '../src/review.ts';
import parity from './parity.json';

// parity.json holds the Windows app's answers. scripts/parity.py writes it.

const seen = (pgn: string) => {
  try {
    return parse(pgn)
      .map((game) => new Review(game, 'white'))
      .map((r) => ({
        moves: r.moves,
        uci: r.positions.at(-1)!.moves,
        fens: r.positions.map(({ pos }) => makeFen(pos.toSetup())),
        control: r.control,
        clocks: r.clocks.map(({ white, black }) => [white, black]),
        result: r.result,
      }));
  } catch {
    return null;
  }
};

it.each(parity.games.map(({ pgn, reviews }) => [pgn.slice(0, 90), pgn, reviews]))(
  'reads the same game as the Windows app: %s',
  (_, pgn, reviews) => {
    expect(seen(pgn as string)).toEqual(reviews);
  },
);

it('gives the same grades as the Windows app', () => {
  const grades = parity.grades as unknown as [Score, Score, 'white' | 'black', Grade][];
  expect(grades.map(([best, played, color]) => classify(best, played, 'e2e4', color))).toEqual(
    grades.map(([, , , grade]) => grade),
  );
  expect(new Set(grades.map(([, , , grade]) => grade)).size).toBe(8);
});
