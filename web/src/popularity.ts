/** The most played move from a position, counted over games loaded from Chess.com. */

import { makeFen } from 'chessops/fen';
import { makeSan, parseSan } from 'chessops/san';
import { startingPosition } from 'chessops/pgn';

import type { ArchiveGame } from './archive.ts';
import { parse, type PgnGame } from './review.ts';

const BATCH = 20;
const PERCENT = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 0, roundingMode: 'halfEven' });

/** Counts the moves played from `target`, a position in EPD. Pauses between batches so the page stays responsive. */
export async function archiveCounts(records: ArchiveGame[], target: string, signal?: AbortSignal) {
  const counts = new Map<string, number>();
  const seen = new Set<string>();
  for (const [i, game] of records.entries()) {
    if (i % BATCH === 0) await new Promise((resolve) => setTimeout(resolve));
    signal?.throwIfAborted();
    const { pgn, url, rules } = game;
    const key = url || pgn;
    if (!pgn || !key || seen.has(key) || rules !== 'chess') continue;
    seen.add(key);
    let parsed: PgnGame;
    try {
      [parsed] = parse(pgn);
    } catch {
      continue;
    }
    // parse() has already checked the start and every move.
    const pos = startingPosition(parsed.headers).unwrap();
    for (const { san } of parsed.moves.mainline()) {
      const move = parseSan(pos, san)!;
      if (makeFen(pos.toSetup(), { epd: true }) === target) {
        const played = makeSan(pos, move);
        counts.set(played, (counts.get(played) ?? 0) + 1);
        break;
      }
      pos.play(move);
    }
  }
  return counts;
}

export function summary(counts: ReadonlyMap<string, number>, total: number, source: string): string {
  if (!counts.size || !total) return `No matching games · ${source}`;
  const highest = Math.max(...counts.values());
  const moves = [...counts].filter(([, count]) => count === highest).map(([move]) => move);
  return `${moves.join(', ')} · ${PERCENT.format(highest / total)} of ${total.toLocaleString('en-US')} games · ${source}`;
}
