import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { readOpenings } from '../src/openings.ts';
import { parse, Review, type Score, terminal } from '../src/review.ts';

const book = await readOpenings(readFileSync(new URL('../src/openings.tsv', import.meta.url), 'utf8'));
const line = (pgn: string) => {
  const review = new Review(parse(pgn)[0], 'white');
  review.recognize(book);
  return review;
};
/** White's winning chances per 1000, with the engine's move. */
const score = (win: number, pv: string[] = []): Score => ({ cp: 0, mate: null, wdl: [win, 0, 1000 - win], depth: 1, pv });

describe('openings', () => {
  it('names the opening as it gets more specific, and keeps the name after the book ends', () => {
    const { openings, labels } = line('1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. h4 h5 7. a4 *');
    expect(openings[0]).toBe('');
    expect(openings[2]).toBe('Sicilian Defense');
    expect(openings[10]).toBe('Sicilian Defense: Najdorf Variation');
    expect(openings.at(-1)).toMatch(/^Sicilian Defense: Najdorf Variation/);
    expect(labels.get(10)).toBe('Book');
    expect(labels.has(13)).toBe(false);
  });

  it('recognizes other move orders, and gaps that lead back to a known position', () => {
    expect(line('1. Nf3 d5 2. d4 *').openings.at(-1)).toBe(line('1. d4 d5 2. Nf3 *').openings.at(-1));
    const london = line('1. d4 d5 2. Bf4 Nf6 3. e3 e6 4. Nf3 c5 5. c3 Nc6 6. Nbd2 Bd6 *');
    expect([...london.labels.keys()]).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(line('1. d4 d5 2. Bf4 Nf6 *').labels.size).toBe(3);
  });

  it('leaves custom starts alone', () => {
    const review = line('[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2"]\n\n1. Nf3 *');
    expect([review.labels.size, review.openings]).toEqual([0, []]);
  });

  it('replaces only Best, Good and Inaccuracy', () => {
    const grade = (loss: number, pv: string[] = []) => {
      const review = line('1. e4 *');
      review.score(0, score(500, pv));
      review.score(1, score(500 - loss));
      return review.labels.get(1);
    };
    expect(grade(0, ['e2e4'])).toBe('Book');
    expect([0, 149, 150, 300].map((loss) => grade(loss))).toEqual(['Book', 'Book', 'Mistake', 'Blunder']);
  });

  it('gives the same grades when the book arrives after the engine', () => {
    const review = new Review(parse('1. f3 e5 2. g4 Qh4# *')[0], 'white');
    [500, 450, 450, 100].forEach((win, n) => review.score(n, score(win)));
    review.score(4, terminal(review.positions[4])!);
    review.recognize(book);
    expect([...review.labels.values()]).toEqual(['Book', 'Book', 'Blunder', 'Best']);
  });

  it('never calls checkmate Book', () => {
    expect(line('1. f3 e5 2. g4 Qh4# *').labels.has(4)).toBe(false);
  });
});
