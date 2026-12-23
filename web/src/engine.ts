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
  /** How many Stockfish processes share the work. */
  engines: number;
  /** For each engine. */
  threads: number;
  /** For each engine. */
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

/** One Stockfish process, started by its first search and restarted once when a search fails. */
class Stockfish {
  private open: () => Transport;
  private options: Options;
  private started: (name: string, threads: number) => void;
  private transport: Transport | null = null;
  private listener: (line: string) => void = () => {};
  private fail: (error: Error) => void = () => {};
  private stopped = false;

  constructor(open: () => Transport, options: Options, started: (name: string, threads: number) => void) {
    this.open = open;
    this.options = options;
    this.started = started;
  }

  /** Ends the current search and refuses new ones. */
  stop() {
    this.stopped = true;
    this.fail(new Error('Stopped'));
    this.close();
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
    this.started(name, threads);
  }

  /** Runs `task` with a started engine. A failure restarts the engine and tries once more. */
  private async attempt<T>(task: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (this.stopped) throw new Error('Stopped');
      try {
        if (!this.transport) await this.start();
        return await task();
      } catch (error) {
        this.close();
        if (this.stopped) throw error;
        if (attempt) throw new Error('Stockfish failed twice. Reopen the game to retry.');
      }
    }
  }

  ready(): Promise<void> {
    return this.attempt(async () => {});
  }

  async search(ply: Ply, ms: number, only?: string[]): Promise<Score> {
    const end = terminal(ply);
    if (end) return end;
    return this.attempt(async () => {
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
    });
  }
}

/** A search to run, and how to hand it to another engine when this one fails. */
interface Job {
  run(fish: Stockfish): Promise<void>;
  undo(): void;
}

/** Reviews one game with a few engines: a variation first, then the viewed position, then the rest. */
export class Engine {
  private emit: (event: EngineEvent) => void;
  private options: Options;
  private fleet: Stockfish[];
  private running = new Set<Stockfish>();
  /** Resumes the engines that have nothing to do. */
  private idle: (() => void)[] = [];
  private stopped = false;
  private focus = 0;
  private branch: { revision: number; ply: Ply } | null = null;

  constructor(open: () => Transport, emit: (event: EngineEvent) => void, options: Options) {
    this.options = options;
    this.emit = (event) => {
      if (!this.stopped) emit(event);
    };
    this.fleet = Array.from({ length: options.engines }, () => {
      const fish: Stockfish = new Stockfish(open, options, (name, threads) => {
        this.running.add(fish);
        this.describe(name, threads);
      });
      return fish;
    });
  }

  private describe(name: string, threads: number) {
    const { size } = this.running;
    const count = (n: number, noun: string) => `${n} ${noun}${n > 1 ? 's' : ''}`;
    const engines = size > 1 ? `${size} engines, each ` : '';
    this.emit({
      kind: 'settings',
      text: `${name} · ${engines}${count(threads, 'thread')} · ${this.options.hashMb} MiB · ${FIRST_PASS_MS}/${DEEPER_MS} ms`,
    });
  }

  prioritize(ply: number, branch: { revision: number; ply: Ply } | null = null) {
    this.focus = ply;
    this.branch = branch;
    this.wake();
  }

  /** Ends the review at once. Nothing is emitted afterwards. */
  stop() {
    this.stopped = true;
    for (const fish of this.fleet) fish.stop();
    this.wake();
  }

  private wake() {
    for (const resume of this.idle.splice(0)) resume();
  }

  /** Whether a move gives up a piece soundly when there was no easy win without it. */
  private async brilliant(fish: Stockfish, before: Ply, after: Ply, pair: Pair): Promise<boolean> {
    if (!sound(pair, before) || !sacrifice(before, after, pair.played)) return false;
    const rest = others(before, after);
    return rest.length > 0 && special(pair.played, await fish.search(before, DEEPER_MS, rest), before);
  }

  /** Analyzes every position. Skips what `known` already holds from an earlier run of the same game. */
  async run(positions: Ply[], known?: Pick<Review, 'scores' | 'verified'>): Promise<void> {
    const scores = positions.map((_, n) => known?.scores.get(n)) as Score[];
    /** Positions and checks no engine has taken yet. */
    const pending = new Set([...positions.keys()].filter((n) => !scores[n]));
    const candidates = new Set<number>();
    /** Positions and checks without a result yet, taken or not. */
    let unscored = pending.size;
    let unchecked = 0;

    /** Picks the moves to check deeper, once every position has a score. */
    const scored = () => {
      for (const n of [...positions.keys()].slice(1)) {
        if (known?.verified.has(n)) continue;
        const [best, played] = [scores[n - 1], scores[n]];
        const { pos } = positions[n - 1];
        if (
          TURNS.has(classify(best, played, positions[n].moves.at(-1)!, pos.turn)) ||
          (sound({ best, played }, positions[n - 1], QUICK_SLACK) && !!sacrifice(positions[n - 1], positions[n], played))
        ) {
          candidates.add(n);
        }
      }
      unchecked = candidates.size;
      refine();
    };
    const refine = () => {
      this.emit(unchecked ? { kind: 'refining', remaining: unchecked } : { kind: 'complete' });
      this.wake();
    };

    const available = () => !!(this.branch || pending.size || candidates.size);
    const take = (): Job | undefined => {
      if (this.branch) {
        const branch = this.branch;
        this.branch = null;
        return {
          run: async (fish) =>
            this.emit({ kind: 'branch', revision: branch.revision, score: await fish.search(branch.ply, DEEPER_MS) }),
          // A newer variation replaces this one.
          undo: () => (this.branch ??= branch),
        };
      }
      if (pending.size) {
        const n = [this.focus, this.focus - 1].find((ply) => pending.has(ply)) ?? Math.min(...pending);
        pending.delete(n);
        return {
          run: async (fish) => {
            scores[n] = await fish.search(positions[n], FIRST_PASS_MS);
            this.emit({ kind: 'score', ply: n, score: scores[n] });
            if (!--unscored) scored();
          },
          undo: () => pending.add(n),
        };
      }
      if (candidates.size) {
        const n = candidates.has(this.focus) ? this.focus : Math.min(...candidates);
        candidates.delete(n);
        return {
          run: async (fish) => {
            const [before, after] = [positions[n - 1], positions[n]];
            const move = after.moves.at(-1)!;
            const best = await fish.search(before, DEEPER_MS);
            const played =
              terminal(after) ?? (best.pv[0] === move ? best : await fish.search(before, DEEPER_MS, [move]));
            const brilliant = await this.brilliant(fish, before, after, { best, played });
            this.emit({ kind: 'verified', ply: n, best, played, brilliant });
            unchecked--;
            refine();
          },
          undo: () => candidates.add(n),
        };
      }
    };

    let left = this.fleet.length;
    const work = async (fish: Stockfish) => {
      let job: Job | undefined;
      try {
        while (!this.stopped) {
          if (!available()) {
            await new Promise<void>((resolve) => this.idle.push(resolve));
            continue;
          }
          // Starting comes first, so an engine that hangs while loading holds nothing up.
          await fish.ready();
          job = take();
          await job?.run(fish);
          job = undefined;
        }
      } catch (error) {
        // The others carry on without this engine. A phone may not have the memory for all of them.
        fish.stop();
        this.running.delete(fish);
        job?.undo();
        this.wake();
        if (!--left) this.emit({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
      }
    };
    if (!unscored) scored();
    await Promise.all(this.fleet.map(work));
    for (const fish of this.fleet) fish.stop();
  }
}
