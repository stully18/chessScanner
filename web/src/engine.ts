import { others, sacrifice, sound, special } from './brilliant.ts';
import { classify, type Pair, type Ply, type Review, type Score, terminal, TURNS } from './review.ts';

/** A running UCI engine. The browser uses a Web Worker, scripts can use a native process. */
export interface Transport {
  send(command: string): void;
  onLine: (line: string) => void;
  onError: (error: Error) => void;
  close(): void;
}

export type EngineEvent =
  | { kind: 'settings'; text: string }
  | { kind: 'score'; ply: number; score: Score }
  | { kind: 'verified'; ply: number; best: Score; played: Score; brilliant: boolean }
  | { kind: 'branch'; revision: number; score: Score }
  | { kind: 'refining'; remaining: number }
  | { kind: 'complete' }
  | { kind: 'failed'; message: string };

export interface Options {
  threads: number;
  hashMb: number;
}

const FIRST_PASS_MS = 120;
const DEEPER_MS = 500;
/** How much a sacrifice may lose in the first pass and still be worth a deeper check. */
const QUICK_SLACK = 0.05;

/** Reads a UCI info line into a White-positive score. `turn` is the side to move. */
export function parseInfo(line: string, turn: 'white' | 'black'): Score | undefined {
  const kind = / score (cp|mate) (-?\d+)/.exec(line);
  const wdl = / wdl (\d+) (\d+) (\d+)/.exec(line);
  const pv = / pv (.+)$/.exec(line);
  if (!kind || !wdl || !pv || / (?:lower|upper)bound /.test(line)) return;
  const value = Number(kind[2]) * (turn === 'white' ? 1 : -1);
  const [win, draw, loss] = wdl.slice(1).map(Number);
  return {
    cp: kind[1] === 'cp' ? value || 0 : null,
    mate: kind[1] === 'mate' ? value : null,
    wdl: turn === 'white' ? [win, draw, loss] : [loss, draw, win],
    depth: Number(/ depth (\d+)/.exec(line)?.[1] ?? 0),
    pv: pv[1].trim().split(' '),
  };
}

/** Reviews one game: a variation first, then the viewed position, then the rest. */
export class Engine {
  private open: () => Transport;
  private emit: (event: EngineEvent) => void;
  private options: Options;
  private transport: Transport | null = null;
  private listener: (line: string) => void = () => {};
  private fail: (error: Error) => void = () => {};
  private wake: () => void = () => {};
  private stopped = false;
  private focus = 0;
  private branch: { revision: number; ply: Ply } | null = null;

  constructor(open: () => Transport, emit: (event: EngineEvent) => void, options: Options) {
    this.open = open;
    this.options = options;
    this.emit = (event) => {
      if (!this.stopped) emit(event);
    };
  }

  prioritize(ply: number, branch: { revision: number; ply: Ply } | null = null) {
    this.focus = ply;
    this.branch = branch;
    this.wake();
  }

  /** Ends the review at once. Nothing is emitted afterwards. */
  stop() {
    this.stopped = true;
    this.fail(new Error('Stopped'));
    this.close();
    this.wake();
  }

  private close() {
    this.transport?.close();
    this.transport = null;
  }

  /** Sends commands and resolves on the first line that `done` accepts. */
  private ask(commands: string[], timeout: number, done: (line: string) => boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.listener = this.fail = () => {};
        if (error) reject(error);
        else resolve();
      };
      const timer = setTimeout(() => finish(new Error('Stockfish stopped responding.')), timeout);
      this.fail = finish;
      this.listener = (line) => {
        if (done(line)) finish();
      };
      for (const command of commands) this.transport!.send(command);
    });
  }

  private async start() {
    const transport = this.open();
    this.transport = transport;
    transport.onLine = (line) => this.transport === transport && this.listener(line);
    transport.onError = (error) => this.transport === transport && this.fail(error);
    let name = 'Stockfish';
    let maxThreads = 1;
    await this.ask(['uci'], 60_000, (line) => {
      if (line.startsWith('id name ')) name = line.slice(8);
      const max = /^option name Threads .* max (\d+)/.exec(line);
      if (max) maxThreads = Number(max[1]);
      return line === 'uciok';
    });
    const threads = Math.min(this.options.threads, maxThreads);
    await this.ask(
      [
        `setoption name Threads value ${threads}`,
        `setoption name Hash value ${this.options.hashMb}`,
        'setoption name UCI_ShowWDL value true',
        'ucinewgame',
        'isready',
      ],
      20_000,
      (line) => line === 'readyok',
    );
    this.emit({
      kind: 'settings',
      text: `${name} · ${threads} thread${threads > 1 ? 's' : ''} · ${this.options.hashMb} MiB · ${FIRST_PASS_MS}/${DEEPER_MS} ms`,
    });
  }

  private async search(ply: Ply, ms: number, only?: string[]): Promise<Score> {
    const end = terminal(ply);
    if (end) return end;
    for (let attempt = 0; ; attempt++) {
      try {
        if (!this.transport) await this.start();
        let score: Score | undefined;
        const moves = ply.moves.length ? ` moves ${ply.moves.join(' ')}` : '';
        await this.ask(
          [`position fen ${ply.start}${moves}`, `go movetime ${ms}${only ? ` searchmoves ${only.join(' ')}` : ''}`],
          ms + 5000,
          (line) => {
            if (line.startsWith('info ')) score = parseInfo(line, ply.pos.turn) ?? score;
            return line.startsWith('bestmove');
          },
        );
        if (!score) throw new Error('Stockfish returned no evaluation.');
        return score;
      } catch (error) {
        this.close();
        if (this.stopped) throw error;
        if (attempt) throw new Error('Stockfish failed twice. Reopen the game to retry.');
      }
    }
  }

  /** Whether a move gives up a piece soundly when there was no easy win without it. */
  private async brilliant(before: Ply, after: Ply, pair: Pair): Promise<boolean> {
    if (!sound(pair, before) || !sacrifice(before, after, pair.played)) return false;
    const rest = others(before, after);
    return rest.length > 0 && special(pair.played, await this.search(before, DEEPER_MS, rest), before);
  }

  /** Analyzes every position. Skips what `known` already holds from an earlier run of the same game. */
  async run(positions: Ply[], known?: Pick<Review, 'scores' | 'verified'>): Promise<void> {
    const scores = positions.map((_, n) => known?.scores.get(n)) as Score[];
    const pending = new Set([...positions.keys()].filter((n) => !scores[n]));
    let candidates: Set<number> | null = null;
    try {
      while (!this.stopped) {
        if (this.branch) {
          const { revision, ply } = this.branch;
          this.branch = null;
          this.emit({ kind: 'branch', revision, score: await this.search(ply, DEEPER_MS) });
        } else if (pending.size) {
          const next = [this.focus, this.focus - 1].find((n) => pending.has(n)) ?? Math.min(...pending);
          scores[next] = await this.search(positions[next], FIRST_PASS_MS);
          pending.delete(next);
          this.emit({ kind: 'score', ply: next, score: scores[next] });
        } else {
          candidates ??= new Set(
            [...positions.keys()].slice(1).filter((n) => {
              if (known?.verified.has(n)) return false;
              const [best, played] = [scores[n - 1], scores[n]];
              const { pos } = positions[n - 1];
              return (
                TURNS.has(classify(best, played, positions[n].moves.at(-1)!, pos.turn)) ||
                (sound({ best, played }, positions[n - 1], QUICK_SLACK) && !!sacrifice(positions[n - 1], positions[n], played))
              );
            }),
          );
          if (candidates.size) {
            const n = candidates.has(this.focus) ? this.focus : Math.min(...candidates);
            this.emit({ kind: 'refining', remaining: candidates.size });
            const move = positions[n].moves.at(-1)!;
            const best = await this.search(positions[n - 1], DEEPER_MS);
            const played =
              terminal(positions[n]) ??
              (best.pv[0] === move ? best : await this.search(positions[n - 1], DEEPER_MS, [move]));
            const brilliant = await this.brilliant(positions[n - 1], positions[n], { best, played });
            this.emit({ kind: 'verified', ply: n, best, played, brilliant });
            candidates.delete(n);
          } else {
            const woken = new Promise<void>((resolve) => (this.wake = resolve));
            this.emit({ kind: 'complete' });
            if (!this.stopped && !this.branch) await woken;
          }
        }
      }
    } catch (error) {
      this.emit({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
    } finally {
      this.close();
    }
  }
}
