import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { Archive, dayMonths, merge, outcome, row } from '../src/archive.ts';

const MONTH = readFileSync(new URL('../../tests/month.json', import.meta.url), 'utf8');
const BASE = 'https://api.chess.com/pub/player/player/games/';
const json = (value: unknown) => new Response(JSON.stringify(value));

/** Answers each request with the next reply. */
function server(...replies: (Response | Error)[]) {
  const calls: { url: string; cache?: string }[] = [];
  const archive = new Archive(async (url, init) => {
    calls.push({ url: String(url), cache: init?.cache });
    const reply = replies.shift()!;
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return { archive, calls };
}

describe('archive', () => {
  it('retries when rate limited, then answers from memory until refreshed', async () => {
    const { archive, calls } = server(
      new Response('', { status: 429, headers: { 'Retry-After': '0' } }),
      new Response(MONTH),
      new Response(MONTH),
    );
    const games = await archive.games('Player', '2026/12');
    expect(games).toHaveLength(2);
    expect(await archive.games('player', '2026/12')).toBe(games);
    expect(calls).toHaveLength(2);
    await archive.games('player', '2026/12', true);
    expect(calls.map(({ cache }) => cache)).toEqual(['default', 'default', 'no-cache']);
    expect(calls[0].url).toBe(`${BASE}2026/12`);
  });

  it('lists months newest first, without duplicates', async () => {
    const { archive } = server(json({ archives: ['2025/09', '2026/01', '2025/09'].map((m) => BASE + m) }));
    expect(await archive.months('PLAYER')).toEqual(['2026/01', '2025/09']);
  });

  it.each([
    ['another host', json({ archives: ['https://evil.test/2025/01'] }), 'Incompatible'],
    ['a bad list', json({ archives: {} }), 'Incompatible'],
    ['no JSON', new Response('<html>'), 'Incompatible'],
    ['missing player', new Response('', { status: 404 }), 'not found'],
    ['refusal', new Response('', { status: 403 }), 'Access denied'],
    ['a long wait', new Response('', { status: 429, headers: { 'Retry-After': '90' } }), 'Retry in 90 seconds'],
  ])('reports %s', async (_, reply, message) => {
    await expect(server(reply).archive.months('player')).rejects.toThrow(message);
  });

  it('rejects malformed games, PGN, names and redirects', async () => {
    for (const game of [null, { white: 'x' }, { black: { username: 3 } }, { end_time: 'soon' }, { pgn: 4 }]) {
      await expect(server(json({ games: [game] })).archive.games('player', '2026/12')).rejects.toThrow('Incompatible');
    }
    await expect(server(new Response('<html>')).archive.pgn('player', '2026/12')).rejects.toThrow('Incompatible');
    expect(() => server().archive.months('../other')).toThrow('username');
    expect(() => server().archive.games('player', '../../x')).toThrow('Invalid archive path');
    const elsewhere = json({ archives: [] });
    Object.defineProperty(elsewhere, 'url', { value: 'https://evil.test/' });
    await expect(server(elsewhere).archive.months('player')).rejects.toThrow('Unsafe');
  });

  it('lets a new player load while the last request is abandoned', async () => {
    const archive = new Archive((url, init) =>
      String(url).includes('/old/')
        ? new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason)))
        : Promise.resolve(json({ archives: [] })),
    );
    const control = new AbortController();
    const old = archive.months('old', false, control.signal);
    const next = archive.months('new');
    setTimeout(() => control.abort(), 5);
    await expect(old).rejects.toThrow();
    expect(await next).toEqual([]);
  });
});

describe('rows', () => {
  const { games } = JSON.parse(MONTH);

  it('describes a game from the player’s side', () => {
    const player = games[0].white.username.toLowerCase();
    expect(row(games[0], player)).toMatchObject({
      side: 'White',
      rating: '478',
      opponent: 'titiloumpaloumpa',
      theirRating: '468',
      result: 'Win',
      problem: '',
    });
    expect(row({ rules: 'crazyhouse' }, 'abc')).toMatchObject({ rating: '—', problem: 'Unsupported: crazyhouse' });
    expect(row({}, 'abc').problem).toBe('Missing PGN');
  });

  it('merges months without repeating games', () => {
    expect(merge([games, games.slice(0, 1)])).toHaveLength(2);
  });

  it('knows result codes and which months a local day touches', () => {
    expect(['timeout', 'timevsinsufficient', 'agreed', 'other'].map(outcome)).toEqual([
      'Loss',
      'Draw',
      'Draw',
      'Unknown',
    ]);
    expect(dayMonths('2025-01-01')).toContain('2025/01');
    expect(dayMonths('2025-06-15')).toEqual(new Set(['2025/06']));
  });
});
