import { describe, expect, it } from 'vitest';

import type { ArchiveGame } from '../src/archive.ts';
import { archiveCounts, summary } from '../src/popularity.ts';
import { parse, Review } from '../src/review.ts';

const game = (moves: string, url = moves): ArchiveGame => ({ url, rules: 'chess', pgn: `${moves} *` });
const epd = (moves: string) => new Review(parse(`${moves} *`)[0], 'white').positions.at(-1)!.keys.at(-1)!;

const start = new Review(parse('1. e4 *')[0], 'white').positions[0].keys[0];

describe('popularity', () => {
  it('counts the next move of each usable game once, whatever the move order', async () => {
    const records = [
      game('1. d4 d5 2. c4 e6'),
      game('1. d4 d5 2. c4 e6', '1. d4 d5 2. c4 e6'),
      game('1. c4 e6 2. d4 d5 3. Nc3'),
      game('1. d4 e6 2. c4 d5 3. Nf3'),
      { ...game('1. d4 d5 2. c4 e6 3. Nf3'), rules: 'chess960' },
      { url: 'no pgn', rules: 'chess' },
      game('1. d4 d5 2. c5', 'illegal'),
      game('1. d4 d5 2. c4 e6', 'ends here'),
    ];
    const counts = await archiveCounts(records, epd('1. d4 d5 2. c4 e6'));
    expect([...counts]).toEqual([['Nc3', 1], ['Nf3', 1]]);
    expect((await archiveCounts(records, start)).get('d4')).toBe(3);
  });

  it('words the result like the desktop app, listing ties', () => {
    expect(summary(new Map([['e4', 2], ['d4', 2], ['c4', 1]]), 5, 'Loaded Chess.com games')).toBe(
      'e4, d4 · 40% of 5 games · Loaded Chess.com games',
    );
    expect(summary(new Map([['e4', 1000]]), 8000, 'x')).toBe('e4 · 12% of 8,000 games · x');
    expect(summary(new Map(), 0, 'x')).toBe('No matching games · x');
  });

  it('stops when the review closes', async () => {
    const control = new AbortController();
    const pending = archiveCounts(Array.from({ length: 100 }, (_, i) => game('1. e4', String(i))), 'x', control.signal);
    control.abort();
    await expect(pending).rejects.toThrow();
  });
});
