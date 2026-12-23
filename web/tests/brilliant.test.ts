import { expect, it } from 'vitest';

import { others, sacrifice, sound, special } from '../src/brilliant.ts';
import { Engine, type EngineEvent, type Transport } from '../src/engine.ts';
import { explain } from '../src/explain.ts';
import { parse, Review, type Score } from '../src/review.ts';

const score = (cp: number | null, mate: number | null = null, pv: string[] = []): Score => {
  const win = Math.max(0, Math.min(1000, 500 + (cp ?? mate! * 1000) / 2));
  return { cp, mate, wdl: [win, 0, 1000 - win], depth: 9, pv };
};
const game = (pgn: string) => new Review(parse(pgn)[0], 'white');
function given(pgn: string, played = score(100)) {
  const [before, after] = game(pgn).positions.slice(-2);
  return sacrifice(before, after, played)?.role;
}
const SMOTHERED = '[FEN "r4r1k/6pp/7N/q7/2Q5/8/6PP/6K1 w - - 0 1"]\n\n1. Qg8+ Rxg8 2. Nf7# *';

it('finds pieces that are given up', () => {
  expect(given(SMOTHERED.replace(' Rxg8 2. Nf7#', ''))).toBe('queen');
  expect(given('1. e4 e5 2. Nf3 d6 3. Bc4 Bg4 4. Nc3 g6 5. Nxe5 *')).toBe('queen');
  expect(given('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Bxf7+ *')).toBe('bishop');
});

it('ignores pawns, trades and safe moves', () => {
  expect(given('1. e4 e5 2. f4 *')).toBeUndefined();
  expect(given('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 *')).toBeUndefined();
  expect(given('1. e4 e5 2. Nf3 Nc6 3. Bb5 *')).toBeUndefined();
});

it('ignores a piece that was lost whatever the player did', () => {
  // The pawn on d5 attacks the rook and the bishop, and White has no check to gain time.
  expect(given('[FEN "1k6/8/4p3/3p4/2B1R3/8/7P/4K3 w - - 0 1"]\n\n1. h3 *')).toBeUndefined();
});

it('needs the sacrifice to be sound and better than the rest', () => {
  const [before] = game('1. e4 *').positions;
  expect(sound({ best: score(100), played: score(100) }, before)).toBe(true);
  expect(sound({ best: score(100), played: score(0) }, before)).toBe(false);
  expect(sound({ best: score(-200), played: score(-200) }, before)).toBe(false);
  expect(special(score(400), score(100), before)).toBe(true);
  expect(special(score(400), score(320), before)).toBe(false);
  expect(special(score(null, 2), score(null, 5), before)).toBe(false);
  expect(special(score(null, 2), score(50), before)).toBe(true);
  expect(special(score(100), score(80), before)).toBe(false);
});

it('lists every other legal move', () => {
  const [before, after] = game('1. e4 *').positions;
  expect(others(before, after)).toHaveLength(19);
  expect(others(before, after)).not.toContain('e2e4');
});

/** Reviews the smothered mate with a scripted engine whose best other move scores `other`. */
function review(other: string) {
  const r = game(SMOTHERED);
  return new Promise<{ r: Review; searches: string[] }>((resolve, reject) => {
    const searches: string[] = [];
    let ply = 0;
    const open = (): Transport => {
      const t: Transport = {
        onLine: () => {},
        onError: () => {},
        close: () => {},
        send(command) {
          const reply = (...lines: string[]) => queueMicrotask(() => lines.forEach((line) => t.onLine(line)));
          if (command === 'uci') reply('uciok');
          if (command === 'isready') reply('readyok');
          if (command.startsWith('position')) ply = command.split(' moves ')[1]?.split(' ').length ?? 0;
          if (command.startsWith('go')) {
            searches.push(command);
            const line = ['mate 2 wdl 1000 0 0 pv c4g8 f8g8 h6f7', 'mate -1 wdl 0 0 1000 pv f8g8 h6f7', 'mate 1 wdl 1000 0 0 pv h6f7'];
            reply(`info depth 9 score ${command.includes('searchmoves') ? other : line[ply]}`, 'bestmove a1a1');
          }
        },
      };
      return t;
    };
    const engine: Engine = new Engine(
      open,
      (event: EngineEvent) => {
        if (event.kind === 'score') r.score(event.ply, event.score);
        if (event.kind === 'verified') r.verify(event.ply, event, event.brilliant);
        if (event.kind === 'failed') reject(new Error(event.message));
        if (event.kind === 'complete') {
          engine.stop();
          resolve({ r, searches });
        }
      },
      { engines: 1, threads: 1, hashMb: 16 },
    );
    void engine.run(r.positions);
  });
}

it('grades a sacrifice as Brilliant only after comparing it with the other moves', async () => {
  const { r, searches } = await review('cp -300 wdl 0 100 900 pv h2h3');
  expect(r.labels.get(1)).toBe('Brilliant');
  expect(searches.filter((command) => command.includes('searchmoves'))).toHaveLength(1);
  expect(r.jump(1)).toBe(1);
  const [before, after] = r.positions;
  const { best, played } = r.pair(1);
  expect(explain(before, after, { best: best!, played: played! }, r.replies(1), 'Brilliant', 'white')).toEqual({
    text: ['This gives up the queen on g8 to force mate in 2: 1... Rxg8 2. Nf7#.'],
    demos: [{ label: 'Show line', from: 'after', line: ['f8g8', 'h6f7'] }],
  });
});

it('keeps the ordinary grade when another move wins easily', async () => {
  const { r } = await review('cp 900 wdl 1000 0 0 pv h2h3');
  expect(r.labels.get(1)).toBe('Best');
});
