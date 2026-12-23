import { Chess, type Position } from 'chessops/chess';
import { parseSan } from 'chessops/san';

import { repetitionKey } from './review.ts';

/** Every position in the known opening lines, with its name. The name is empty between two named positions. */
export type Openings = ReadonlyMap<string, string>;

/** How long to work before letting the page respond. */
const SLICE_MS = 8;

/** Reads lines of ECO code, name and moves. Works in short slices, so a phone stays responsive. */
export async function readOpenings(text: string): Promise<Openings> {
  const names = new Map<string, string>();
  // Lines share most of their first moves, so each one is played only once.
  const played = new Map<string, Position>([['', Chess.default()]]);
  let started = performance.now();
  for (const line of text.trim().split(/\r?\n/).slice(1)) {
    const [, name, pgn] = line.split('\t');
    let path = '';
    let pos = played.get(path)!;
    for (const san of pgn.split(' ').filter((token) => !/^\d+\.+$/.test(token))) {
      path += ` ${san}`;
      let next = played.get(path);
      if (!next) {
        const move = parseSan(pos, san);
        if (!move) throw new Error(`Illegal move ${san} in ${name}.`);
        next = pos.clone();
        next.play(move);
        played.set(path, next);
        const key = repetitionKey(next);
        if (!names.has(key)) names.set(key, '');
      }
      pos = next;
    }
    names.set(repetitionKey(pos), name);
    if (performance.now() - started > SLICE_MS) {
      await new Promise((resolve) => setTimeout(resolve));
      started = performance.now();
    }
  }
  return names;
}

let loading: Promise<Openings> | undefined;

/** The opening book, downloaded once with the first review. A failed download is tried again next time. */
export function loadOpenings(): Promise<Openings> {
  loading ??= import('./openings.tsv?raw')
    .then((file) => readOpenings(file.default))
    .catch((error) => {
      loading = undefined;
      throw error;
    });
  return loading;
}
