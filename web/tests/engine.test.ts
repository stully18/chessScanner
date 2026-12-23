import { expect, it } from 'vitest';

import { browserOptions } from '../src/browserEngine.ts';
import { Engine, type EngineEvent, parseInfo, type Transport } from '../src/engine.ts';
import { parse, Review } from '../src/review.ts';

const { positions } = new Review(parse('1. e4 e5 2. Nf3 *')[0], 'white');

/** A scripted engine. `crash` decides, per search, whether it dies instead of answering. */
function fake(crash: (search: number) => boolean) {
  const log: string[] = [];
  let searches = 0;
  let opened = 0;
  const open = (): Transport => {
    opened++;
    const transport: Transport = {
      onLine: () => {},
      onError: () => {},
      close: () => {},
      send(command) {
        log.push(command);
        const reply = (...lines: string[]) => queueMicrotask(() => lines.forEach((l) => transport.onLine(l)));
        if (command === 'uci') reply('id name Fake', 'option name Threads type spin default 1 min 1 max 1', 'uciok');
        if (command === 'isready') reply('readyok');
        if (command.startsWith('go')) {
          if (crash(++searches)) queueMicrotask(() => transport.onError(new Error('crash')));
          else reply('info depth 9 score cp 0 wdl 0 1000 0 pv a2a3', 'bestmove a2a3');
        }
      },
    };
    return transport;
  };
  return { open, log, opened: () => opened };
}

function review(open: () => Transport, setup: (engine: Engine) => void = () => {}, engines = 1) {
  return new Promise<EngineEvent[]>((resolve) => {
    const events: EngineEvent[] = [];
    const engine = new Engine(
      open,
      (event) => {
        events.push(event);
        if (event.kind === 'complete' || event.kind === 'failed') {
          engine.stop();
          resolve(events);
        }
      },
      { engines, threads: 4, hashMb: 16 },
    );
    setup(engine);
    void engine.run(positions);
  });
}

const order = (events: EngineEvent[]) =>
  events.filter((e) => e.kind === 'score' || e.kind === 'branch').map((e) => (e.kind === 'score' ? e.ply : 'branch'));

it('reads scores from White’s side', () => {
  const info = 'info depth 12 seldepth 20 multipv 1 score cp 35 wdl 100 850 50 nodes 9 pv e7e5 g1f3';
  expect(parseInfo(info, 'black')).toEqual({ cp: -35, mate: null, wdl: [50, 850, 100], depth: 12, pv: ['e7e5', 'g1f3'] });
  expect(parseInfo('info depth 3 score mate -2 wdl 0 0 1000 pv a2a3', 'white')?.mate).toBe(-2);
  expect(parseInfo('info depth 3 score cp 9 lowerbound wdl 1 998 1 pv a2a3', 'white')).toBeUndefined();
});

it('searches a variation, then the viewed position, then the rest', async () => {
  const engine = fake(() => false);
  const events = await review(engine.open, (e) => e.prioritize(3, { revision: 1, ply: positions[2] }));
  expect(order(events)).toEqual(['branch', 3, 2, 0, 1]);
  expect(engine.log).toContain('setoption name Threads value 1');
  expect(engine.log.some((c) => c.endsWith(' moves e2e4 e7e5 g1f3'))).toBe(true);
});

it('restarts once after a crash and finishes', async () => {
  const engine = fake((search) => search === 2);
  const events = await review(engine.open);
  expect(order(events)).toEqual([0, 1, 2, 3]);
  expect(engine.opened()).toBe(2);
});

it('reports failure when the engine keeps crashing', async () => {
  const events = await review(fake(() => true).open);
  expect(events.at(-1)).toMatchObject({ kind: 'failed', message: expect.stringContaining('failed twice') });
});

it('emits nothing after it is stopped', async () => {
  const events: EngineEvent[] = [];
  const engine: Engine = new Engine(
    fake(() => false).open,
    (event) => {
      events.push(event);
      if (event.kind === 'score') engine.stop();
    },
    { engines: 1, threads: 1, hashMb: 16 },
  );
  await engine.run(positions);
  expect(order(events)).toEqual([0]);
});

it('searches only what a reopened review is missing', async () => {
  const reopened = new Review(parse('1. e4 e5 2. Nf3 *')[0], 'white');
  const first = await review(fake(() => false).open);
  for (const event of first) {
    if (event.kind === 'score') reopened.score(event.ply, event.score);
  }
  const all = fake(() => false);
  const events: EngineEvent[] = [];
  const run = (engine: { open: () => Transport }) =>
    new Promise<void>((resolve) => {
      const again = new Engine(
        engine.open,
        (event) => {
          events.push(event);
          if (event.kind === 'complete') {
            again.stop();
            resolve();
          }
        },
        { engines: 1, threads: 1, hashMb: 16 },
      );
      void again.run(reopened.positions, reopened);
    });
  await run(all);
  expect(all.log).toEqual([]);
  reopened.scores.delete(2);
  await run(fake(() => false));
  expect(events.map((event) => event.kind)).toEqual(['complete', 'settings', 'score', 'complete']);
  expect(order(events)).toEqual([2]);
});

it('shares the work between engines', async () => {
  const engine = fake(() => false);
  const events = await review(engine.open, () => {}, 3);
  expect(engine.opened()).toBe(3);
  expect(order(events).sort()).toEqual([0, 1, 2, 3]);
  expect(events.filter((event) => event.kind === 'complete')).toHaveLength(1);
});

it('finishes on the engines that work', async () => {
  const good = fake(() => false);
  const bad = fake(() => true);
  let opened = 0;
  // The first engine fails every search, its restart included.
  const open = () => (opened++ === 0 || opened > 2 ? bad : good).open();
  const events = await review(open, () => {}, 2);
  expect(order(events).sort()).toEqual([0, 1, 2, 3]);
  expect(bad.opened()).toBe(2);
  expect(events.at(-1)).toEqual({ kind: 'complete' });
});

it('does not wait for an engine that hangs while loading', async () => {
  const good = fake(() => false);
  let opened = 0;
  const silent: Transport = { send: () => {}, onLine: () => {}, onError: () => {}, close: () => {} };
  const events = await review(() => (opened++ ? good.open() : silent), () => {}, 2);
  expect(order(events).sort()).toEqual([0, 1, 2, 3]);
  expect(events.at(-1)).toEqual({ kind: 'complete' });
});

it('uses at most half the processor', () => {
  expect([1, 2, 4, 6, 8, 16].map((cores) => browserOptions(cores))).toEqual([
    { engines: 1, threads: 1, hashMb: 128 },
    { engines: 1, threads: 1, hashMb: 128 },
    { engines: 2, threads: 1, hashMb: 64 },
    { engines: 3, threads: 1, hashMb: 42 },
    { engines: 3, threads: 1, hashMb: 42 },
    { engines: 3, threads: 2, hashMb: 42 },
  ]);
});
