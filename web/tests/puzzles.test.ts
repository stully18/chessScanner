import { afterEach, describe, expect, it, vi } from 'vitest';

import { attempt, finished, Lichess, NEW_SESSION, record, restart, type Session, step } from '../src/puzzles.ts';

const BACK_RANK = 'r5k1/5ppp/8/8/8/8/4QPPP/4R1K1 w - - 0 1';
const body = (fen: unknown, solution: unknown, rating: unknown = 1500) => ({ puzzle: { fen, solution, rating } });
const json = (value: unknown) => new Response(JSON.stringify(value));
const GOOD = body(BACK_RANK, ['e2e8', 'a8e8', 'e1e8']);

/** Answers each request with the next reply. */
function server(...replies: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const lichess = new Lichess(async (url, init) => {
    calls.push({ url: String(url), init: init! });
    const reply = replies.shift()!;
    if (reply instanceof Error) throw reply;
    return reply;
  });
  return { lichess, calls };
}

afterEach(() => void vi.useRealTimers());

describe('puzzles', () => {
  it('asks for the daily or a random puzzle without custom headers', async () => {
    const { lichess, calls } = server(json(GOOD), json(GOOD));
    expect(await lichess.puzzle(null)).toMatchObject({ difficulty: null, rating: 1500, side: 'white', index: 0 });
    expect((await lichess.puzzle('Hardest')).difficulty).toBe('Hardest');
    expect(calls.map(({ url }) => url)).toEqual([
      'https://lichess.org/api/puzzle/daily',
      'https://lichess.org/api/puzzle/next?difficulty=hardest',
    ]);
    expect(calls[0].init.credentials).toBe('omit');
    expect(calls[0].init.headers).toBeUndefined();
  });

  it('rejects wrong moves, answers right ones and reaches the end', async () => {
    const puzzle = await server(json(GOOD)).lichess.puzzle(null);
    expect(attempt(puzzle, 'e2e7')).toBeNull();
    const replied = attempt(puzzle, 'e2e8')!;
    expect(replied.index).toBe(2);
    expect(replied.ply.moves).toEqual(['e2e8', 'a8e8']);
    expect(attempt(replied, 'e1e8')!.index).toBe(3);
  });

  it('needs the promotion the solution names, and takes either way of writing castling', async () => {
    const { lichess } = server(
      json(body('7k/P7/8/8/8/8/8/K7 w - - 0 1', ['a7a8n'])),
      json(body('4k3/8/8/8/8/8/8/4K2R w K - 0 1', ['e1g1'])),
    );
    const promotion = await lichess.puzzle(null);
    expect(attempt(promotion, 'a7a8q')).toBeNull();
    expect(attempt(promotion, 'a7a8n')!.index).toBe(1);
    expect(attempt(await lichess.puzzle(null), 'e1h1')!.index).toBe(1);
  });

  it.each([
    ['no JSON', new Response('<html>')],
    ['no puzzle', json({})],
    ['a bad position', json(body('nonsense', ['e2e8']))],
    ['no solution', json(body(BACK_RANK, []))],
    ['an illegal later move', json(body(BACK_RANK, ['e2e8', 'a8a1']))],
    ['no rating', json(body(BACK_RANK, ['e2e8'], null))],
    ['a server error', new Response('', { status: 500 })],
    ['no connection', new TypeError('offline')],
  ])('reports %s', async (_, reply) => {
    await expect(server(reply).lichess.puzzle(null)).rejects.toThrow('Could not load a puzzle from Lichess. Try again.');
  });

  it('waits a minute after being limited', async () => {
    vi.useFakeTimers();
    const { lichess, calls } = server(new Response('', { status: 429 }), json(GOOD));
    await expect(lichess.puzzle(null)).rejects.toThrow('limiting requests');
    vi.advanceTimersByTime(59_000);
    await expect(lichess.puzzle(null)).rejects.toThrow('limiting requests');
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(1000);
    await expect(lichess.puzzle(null)).resolves.toBeDefined();
  });

  it('sends one request at a time and drops abandoned ones', async () => {
    let answer!: (response: Response) => void;
    let calls = 0;
    const lichess = new Lichess(() => {
      calls++;
      return new Promise((resolve) => (answer = resolve));
    });
    const control = new AbortController();
    const running = lichess.puzzle(null);
    const abandoned = lichess.puzzle(null, control.signal);
    control.abort();
    await vi.waitFor(() => expect(calls).toBe(1));
    answer(json(GOOD));
    await running;
    await expect(abandoned).rejects.toThrow();
    expect(calls).toBe(1);
  });
});

describe('solutions and sessions', () => {
  it('steps through the solution and starts over', async () => {
    const puzzle = await server(json(GOOD)).lichess.puzzle(null);
    const end = step(step(step(puzzle)));
    expect([puzzle, step(puzzle), end].map(finished)).toEqual([false, false, true]);
    expect(end.ply.pos.isCheckmate()).toBe(true);
    expect(restart(end)).toEqual(puzzle);
  });

  it('names the first theme that says something', async () => {
    const themed = (themes: unknown) => json({ puzzle: { ...GOOD.puzzle, themes } });
    const { lichess } = server(themed(['middlegame', 'short', 'backRankMate', 'mateIn2']), themed(['mateIn2']), themed(['short']), themed(7));
    const names = [];
    for (let i = 0; i < 4; i++) names.push((await lichess.puzzle(null)).theme);
    expect(names).toEqual(['Back rank mate', 'Mate in 2', undefined, undefined]);
  });

  it('counts each puzzle once, and only clean solves for streak and accuracy', () => {
    const play = (...events: [string, Parameters<typeof record>[2]][]) => {
      const { solved, tried, clean, streak } = events.reduce<Session>((s, [id, event]) => record(s, id, event), NEW_SESSION);
      return [solved, tried, clean, streak];
    };
    expect(play(['a', 'solved'], ['b', 'solved'])).toEqual([2, 2, 2, 2]);
    expect(play(['a', 'solved'], ['a', 'solved'], ['a', 'miss'])).toEqual([1, 1, 1, 1]);
    // Solved after a wrong move or a hint.
    expect(play(['a', 'solved'], ['b', 'miss'], ['b', 'miss'], ['b', 'solved'])).toEqual([2, 2, 1, 0]);
    // Retried after seeing the solution.
    expect(play(['a', 'miss'], ['a', 'shown'], ['a', 'solved'], ['b', 'solved'])).toEqual([1, 2, 1, 1]);
  });
});
