/** Public Chess.com archives. The browser's own cache revalidates repeat requests. */

const ORIGIN = 'https://api.chess.com';
const MONTH = /^\d{4}\/(?:0[1-9]|1[0-2])$/;
const DRAWS = new Set([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
  'draw',
  'threecheckdraw',
]);
const LOSSES = new Set([
  'checkmated',
  'timeout',
  'resigned',
  'lose',
  'abandoned',
  'kingofthehill',
  'threecheck',
  'bughousepartnerlose',
]);

export interface ArchivePlayer {
  username?: string;
  rating?: number;
  result?: string;
}

export interface ArchiveGame {
  url?: string;
  pgn?: string;
  rules?: string;
  time_class?: string;
  time_control?: string;
  end_time?: number;
  white?: ArchivePlayer;
  black?: ArchivePlayer;
}

export type Outcome = 'Win' | 'Draw' | 'Loss' | 'Unknown';

export function playerKey(name: string): string {
  const key = name.trim().toLowerCase();
  if (!/^[a-z0-9_-]+$/.test(key)) throw new Error('Enter a Chess.com username.');
  return key;
}

export function outcome(code?: string): Outcome {
  if (code === 'win') return 'Win';
  if (code && LOSSES.has(code)) return 'Loss';
  return code && DRAWS.has(code) ? 'Draw' : 'Unknown';
}

/** The archive months, which use UTC, that a local YYYY-MM-DD day can fall in. */
export function dayMonths(day: string): Set<string> {
  const [year, month, date] = day.split('-').map(Number);
  const ends = [new Date(year, month - 1, date), new Date(year, month - 1, date, 23, 59, 59, 999)];
  return new Set(ends.map((end) => end.toISOString().slice(0, 7).replace('-', '/')));
}

const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

const text = (value: unknown) => value === undefined || value === null || typeof value === 'string';

function isGame(game: unknown): game is ArchiveGame {
  if (typeof game !== 'object' || game === null) return false;
  const g = game as Record<string, unknown>;
  const player = (side: unknown) =>
    side === undefined ||
    (typeof side === 'object' &&
      side !== null &&
      text((side as ArchivePlayer).username) &&
      text((side as ArchivePlayer).result));
  return (
    player(g.white) &&
    player(g.black) &&
    (g.end_time == null || (Number.isFinite(g.end_time) && Math.abs(g.end_time as number) < 1e11)) &&
    [g.url, g.pgn, g.rules, g.time_class, g.time_control].every(text)
  );
}

export class Archive {
  private request: typeof fetch;
  private queue: Promise<unknown> = Promise.resolve();
  private cache = new Map<string, unknown>();
  private resume = 0;

  constructor(request: typeof fetch = (...args) => fetch(...args)) {
    this.request = request;
  }

  /** Months with games, newest first, as YYYY/MM. */
  months(player: string, refresh = false, signal?: AbortSignal): Promise<string[]> {
    const base = `${ORIGIN}/pub/player/${playerKey(player)}/games/`;
    return this.get(`${base}archives`, refresh, signal, async (response) => {
      const { archives } = await response.json();
      const months: string[] = archives.map((url: string) => {
        const lower = url.toLowerCase();
        const month = lower.slice(base.length);
        if (!lower.startsWith(base) || !MONTH.test(month)) throw new Error();
        return month;
      });
      return [...new Set(months)].sort().reverse();
    });
  }

  games(player: string, month: string, refresh = false, signal?: AbortSignal): Promise<ArchiveGame[]> {
    return this.get(this.path(player, month), refresh, signal, async (response) => {
      const { games } = await response.json();
      if (!Array.isArray(games) || !games.every(isGame)) throw new Error();
      return games;
    });
  }

  pgn(player: string, month: string, signal?: AbortSignal): Promise<string> {
    return this.get(`${this.path(player, month)}/pgn`, true, signal, async (response) => {
      const pgn = await response.text();
      if (pgn.trim() && !pgn.trimStart().startsWith('[')) throw new Error();
      return pgn;
    });
  }

  private path(player: string, month: string) {
    if (!MONTH.test(month)) throw new Error('Invalid archive path.');
    return `${ORIGIN}/pub/player/${playerKey(player)}/games/${month}`;
  }

  /** Chess.com limits parallel requests, so they run one at a time. */
  private get<T>(
    url: string,
    refresh: boolean,
    signal: AbortSignal | undefined,
    decode: (response: Response) => Promise<T>,
  ): Promise<T> {
    const result = this.queue.then(async () => {
      signal?.throwIfAborted();
      if (!refresh && this.cache.has(url)) return this.cache.get(url) as T;
      const response = await this.fetch(url, refresh, signal);
      let value: T;
      try {
        value = await decode(response);
      } catch {
        signal?.throwIfAborted();
        throw new Error('Incompatible Chess.com response.');
      }
      this.cache.set(url, value);
      return value;
    });
    this.queue = result.catch(() => {});
    return result;
  }

  private async fetch(url: string, refresh: boolean, signal?: AbortSignal): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      await pause(Math.max(0, this.resume - Date.now()), signal);
      const backoff = 2 ** attempt;
      let response: Response;
      try {
        const timeout = AbortSignal.timeout(35_000);
        response = await this.request(url, {
          cache: refresh ? 'no-cache' : 'default',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch {
        signal?.throwIfAborted();
        if (attempt === 2) throw new Error('Could not reach Chess.com. Check your connection, or try again in a few minutes.');
        await pause(backoff * 1000, signal);
        continue;
      }
      if (response.url && response.url.replace(/\/$/, '').toLowerCase() !== url) {
        throw new Error('Unsafe archive redirect.');
      }
      const { status } = response;
      if (status === 429 || status === 408 || status >= 500) {
        const wait = Number(response.headers.get('retry-after') ?? NaN);
        const delay = Number.isFinite(wait) ? Math.max(0, wait) : backoff;
        this.resume = Date.now() + delay * 1000;
        if (attempt === 2 || delay > 30) {
          throw new Error(`Chess.com HTTP ${status}. Retry in ${Math.round(delay)} seconds.`);
        }
        continue;
      }
      if (status === 404) throw new Error('Player or archive not found (404).');
      if (status === 403) throw new Error('Access denied by Chess.com (403).');
      if (status !== 200) throw new Error(`Unexpected response (${status}).`);
      return response;
    }
  }
}

export interface Row {
  game: ArchiveGame;
  finished: string;
  side: 'White' | 'Black' | '—';
  rating: string;
  opponent: string;
  theirRating: string;
  result: Outcome;
  speed: string;
  clock: string;
  /** Why the game can't be reviewed, if it can't. */
  problem: string;
}

function localTime(seconds: number): string {
  const d = new Date(seconds * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}  ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function row(game: ArchiveGame, key: string): Row {
  const { white = {}, black = {}, rules = 'chess' } = game;
  const is = (player: ArchivePlayer) => player.username?.toLowerCase() === key;
  const side = is(white) ? 'White' : is(black) ? 'Black' : '—';
  const [me, them] = side === 'White' ? [white, black] : side === 'Black' ? [black, white] : [{}, {}];
  return {
    game,
    finished: game.end_time == null ? '—' : localTime(game.end_time),
    side,
    rating: String(me.rating ?? '—'),
    opponent: them.username ?? '—',
    theirRating: String(them.rating ?? '—'),
    result: outcome(me.result),
    speed: game.time_class || '—',
    clock: game.time_control || '—',
    problem: rules !== 'chess' ? `Unsupported: ${rules}` : game.pgn ? '' : 'Missing PGN',
  };
}

/** Every loaded game once, newest first. */
export function merge(months: Iterable<ArchiveGame[]>): ArchiveGame[] {
  const games = new Map<string, ArchiveGame>();
  for (const month of months) for (const game of month) games.set(game.url || JSON.stringify(game), game);
  return [...games.values()].sort((a, b) => (b.end_time ?? 0) - (a.end_time ?? 0));
}
