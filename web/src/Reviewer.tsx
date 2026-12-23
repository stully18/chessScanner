import type { Color } from 'chessops/types';
import { makePgn } from 'chessops/pgn';
import {
  type KeyboardEvent as TabKey,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';

import type { ArchiveGame } from './archive.ts';
import { type Arrow, Board } from './Board.tsx';
import { browserOptions, openBrowserEngine } from './browserEngine.ts';
import { Engine, type EngineEvent } from './engine.ts';
import { type Demo, explain } from './explain.ts';
import { Icon, type IconName } from './icons.tsx';
import { Momentum } from './Momentum.tsx';
import { Moves } from './Moves.tsx';
import { loadOpenings } from './openings.ts';
import { archiveCounts, summary } from './popularity.ts';
import { display, follow, type Ply, type Review, sanLine, TURNS } from './review.ts';
import { Summary } from './Summary.tsx';
import { Badge, GRADES, RESULT_TONES, saveFile, still, usePhone } from './ui.tsx';

const NAME = { white: 'White', black: 'Black' } as const;
const other = (color: Color): Color => (color === 'white' ? 'black' : 'white');
/** Time between moves when a line plays by itself. */
const STEP_MS = 900;
/** Time for each move when a jump replays the moves on the way, and the most a whole jump may take. */
const REPLAY_MS = 140;
const REPLAY_LIMIT_MS = 2000;

interface Props {
  review: Review;
  games: () => ArchiveGame[];
  onBack: () => void;
}

export function Reviewer({ review: r, games, onBack }: Props) {
  const phone = usePhone();
  const [, render] = useReducer((n: number) => n + 1, 0);
  const [bottom, setBottom] = useState(r.side);
  const [before, setBefore] = useState(false);
  const [animate, setAnimate] = useState(false);
  /** The ply on the board while a jump replays the moves on the way, and the time each one gets. */
  const [replay, setReplay] = useState<{ ply: number; pace: number } | null>(null);
  const [details, setDetails] = useState(false);
  /** Whether the summary is open in place of the move details. A review starts there. */
  const [overview, setOverview] = useState(!r.cursor && !r.branch);
  const [progress, setProgress] = useState(r.scores.size / r.positions.length / 2);
  const [status, setStatus] = useState('Loading Stockfish…');
  const engine = useRef<Engine | null>(null);
  const playing = useRef(0);
  const frame = useRef(0);
  /** Stops whatever is playing on the board. */
  function halt() {
    clearTimeout(playing.current);
    cancelAnimationFrame(frame.current);
    setReplay(null);
  }
  useEffect(() => halt, [r]);

  useEffect(() => {
    let checks = 0;
    const accept = (event: EngineEvent) => {
      if (event.kind === 'settings') r.settings = event.text;
      if (event.kind === 'refining') {
        setStatus(`Refining · ${event.remaining} remaining`);
        checks = Math.max(checks, event.remaining);
        setProgress(1 - event.remaining / checks / 2);
      }
      if (event.kind === 'complete') {
        setStatus('Review complete');
        r.complete = true;
      }
      if (event.kind === 'failed') setStatus(`Analysis unavailable · ${event.message}`);
      if (event.kind === 'score') {
        r.score(event.ply, event.score);
        setStatus(`Analyzed ${r.scores.size} / ${r.positions.length} positions`);
        // The deeper checks are the other half.
        setProgress(r.scores.size / r.positions.length / 2);
      }
      if (event.kind === 'verified') r.verify(event.ply, event, event.brilliant);
      if (event.kind === 'branch' && event.revision === r.revision) r.branchScore = event.score;
      render();
    };
    const current = new Engine(openBrowserEngine, accept, browserOptions());
    engine.current = current;
    // A reopened game may still show a variation.
    current.prioritize(r.cursor, r.branch && { revision: r.revision, ply: r.branch });
    void current.run(r.positions, r);
    return () => current.stop();
  }, [r]);

  useEffect(() => {
    let open = true;
    loadOpenings().then(
      (book) => {
        if (!open) return;
        r.recognize(book);
        render();
      },
      // Without the book, every move keeps Stockfish's grade.
      () => {},
    );
    return () => void (open = false);
  }, [r]);

  /** Shows a new position and points the engine at it. */
  function moved(motion = false) {
    halt();
    setAnimate(motion && !still());
    setBefore(false);
    setOverview(false);
    engine.current?.prioritize(r.cursor, r.branch && { revision: r.revision, ply: r.branch });
    render();
  }

  /** Goes to a ply. A jump replays the moves on the way, a step slides one move, and a cut does neither. */
  function seek(n: number, motion: 'jump' | 'step' | 'cut' = 'jump') {
    if (n < 0 || n >= r.positions.length) return;
    const from = replay?.ply ?? (r.branch ? r.origin : before ? r.cursor - 1 : r.cursor);
    const next = !replay && !before && !r.branch && Math.abs(n - r.cursor) === 1;
    r.seek(n);
    moved(motion === 'step' && next);
    if (motion === 'jump' && from !== n && !still()) run(from, n);
  }

  /** Replays the moves between two plies on the board. The rest of the review is already at the end. */
  function run(from: number, to: number) {
    const count = Math.abs(to - from);
    const pace = Math.min(REPLAY_MS, REPLAY_LIMIT_MS / count);
    const started = performance.now();
    const draw = (now: number) => {
      // Going by the clock keeps a slow device on time.
      const passed = Math.max(0, Math.floor((now - started) / pace));
      if (passed >= count) return setReplay(null);
      const ply = from + Math.sign(to - from) * (passed + 1);
      setReplay((shown) => (shown?.ply === ply ? shown : { ply, pace }));
      frame.current = requestAnimationFrame(draw);
    };
    setAnimate(true);
    setReplay({ ply: from, pace });
    frame.current = requestAnimationFrame(draw);
  }

  /** Leaves the summary. On a phone it can be scrolled far below the board. */
  function leave(n?: number) {
    if (phone) scrollTo(0, 0);
    if (n === undefined) setOverview(false);
    else seek(n);
  }

  /** Left and Right on a focused tab switch tabs, instead of stepping through the game. */
  function onTabKey(event: TabKey<HTMLElement>) {
    if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    // Go by the focused tab: Home, End or a jump can select the other one while the focus stays.
    const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')];
    const next = tabs[1 - tabs.indexOf(event.target as HTMLElement)];
    setOverview(next.id === 'summary-tab');
    next.focus();
  }

  function step(direction: 1 | -1, jump = false, repeat = false) {
    const n = jump ? r.jump(direction) : r.cursor + direction;
    if (n !== undefined) seek(n, jump ? 'jump' : repeat ? 'cut' : 'step');
  }

  function toggle() {
    if (!r.cursor || r.branch) return;
    halt();
    setAnimate(false);
    setBefore(!before);
  }

  function flip() {
    if (!replay) setAnimate(false);
    setBottom(other(bottom));
  }

  function vary(from: number, branch: Ply) {
    r.vary(branch, from);
    moved();
  }

  /** Plays an explanation's line on the board, one move at a time. */
  function show({ from, line }: Demo) {
    const start = from === 'before' ? n - 1 : n;
    let length = 0;
    const next = () => {
      r.vary(follow(r.positions[start], line.slice(0, ++length)).ply, start);
      moved(true);
      if (length < line.length) playing.current = window.setTimeout(next, STEP_MS);
    };
    if (from === 'before' || r.branch) {
      r.vary(r.positions[start], start);
      moved();
      playing.current = window.setTimeout(next, STEP_MS);
    } else next();
  }

  const n = r.cursor;
  const last = r.moves.length - 1;
  /** The ply on the board, outside a variation. */
  const at = replay?.ply ?? (before ? n - 1 : n);
  const shown = r.branch ?? r.positions[at];

  function onKey(event: KeyboardEvent) {
    const { key, repeat } = event;
    const target = event.target as HTMLElement;
    if (event.altKey || event.metaKey || event.shiftKey || target.closest('input, textarea, select')) return;
    const arrow = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
    if (arrow) step(arrow, event.ctrlKey, repeat);
    else if (event.ctrlKey) return;
    else {
      const shortcut = {
        b: toggle,
        f: flip,
        home: () => seek(0),
        end: () => seek(last),
      }[key.toLowerCase()];
      if (!shortcut) return;
      if (!repeat) shortcut();
    }
    event.preventDefault();
  }
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => keys.current(event);
    addEventListener('keydown', listen);
    return () => removeEventListener('keydown', listen);
  }, []);
  // The move list is memoized, so it needs a callback that never changes.
  const seekLatest = useRef(seek);
  seekLatest.current = seek;
  const select = useCallback((ply: number) => seekLatest.current(ply), []);

  const { best, played } = r.pair(n);
  const label = r.branch ? undefined : r.labels.get(n);
  const move = n ? r.positions[n].moves.at(-1)! : undefined;
  const preferred = n ? best?.pv[0] : undefined;
  const preferredSan = preferred && sanLine(r.positions[n - 1], [preferred]).replace(/^\d+\.+ /, '');
  // A Brilliant move can be a hair behind the engine's favorite, and an opening move is a choice of its own.
  // Pointing at another move would only confuse.
  const settled = label === 'Brilliant' || label === 'Book';
  const differs = preferred !== undefined && preferred !== move && !settled;
  const arrows: Arrow[] = [];
  if (differs && !r.branch) {
    arrows.push({ uci: move!, kind: 'played' });
    arrows.push({ uci: preferred, kind: 'best' });
  }
  const score = r.branch ? r.branchScore : before ? best : r.scores.get(n);

  const h = (key: string) => r.game.headers.get(key);
  const clocks = r.branch ? undefined : r.clocks[at];

  const failed = status.startsWith('Analysis unavailable');
  let takeaway = `${phone ? 'Tap the arrows' : 'Use ← and →'} to replay the game, or move a piece to try a variation.`;
  if (r.branch) {
    takeaway = `From ply ${r.origin} · ${sanLine(r.positions[r.origin], r.branch.moves.slice(r.origin))}`;
  } else if (n) {
    const who = r.positions[n - 1].pos.turn === r.side ? 'You' : 'Your opponent';
    takeaway = `${who} played ${r.san(n)}`;
    if (label === 'Book') takeaway += ', a known opening move.';
    else if (!preferredSan) takeaway += '.';
    else if (label === 'Brilliant') takeaway += ', a sound sacrifice.';
    else if (!differs) takeaway += ', Stockfish’s first choice.';
    else takeaway += `. Stockfish preferred ${preferredSan}.`;
  }

  // A turning point's first grade can change, so its reason waits for the deeper check.
  const provisional = !!label && TURNS.has(label) && !r.verified.has(n);
  const why = useMemo(
    () =>
      label && label !== 'Book' && !provisional && best && played
        ? explain(r.positions[n - 1], r.positions[n], { best, played }, r.replies(n), label, r.side)
        : undefined,
    [r, n, label, provisional, best, played],
  );

  const source = r.branch || !n ? score : best;
  const start = r.branch ? n : Math.max(0, n - 1);
  const checked = r.verified.has(n) ? 'verified' : provisional ? 'provisional' : '';

  const tab = (id: string, label: string, selected: boolean) => (
    <button
      id={`${id}-tab`}
      role="tab"
      aria-selected={selected}
      aria-controls={selected ? 'review-panel' : undefined}
      tabIndex={selected ? 0 : -1}
      // A click leaves the focus alone, so the arrow keys go on stepping through the game.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => setOverview(id === 'summary')}
    >
      {label}
    </button>
  );

  const player = (color: Color) => (
    <Player
      name={h(NAME[color]) ?? '?'}
      rating={h(`${NAME[color]}Elo`) ?? '—'}
      color={color}
      seconds={clocks?.[color] ?? null}
      result={color === r.side ? r.result : '*'}
    />
  );

  return (
    <main className="workspace">
      <div className="row titlebar">
        <button className="quiet back" aria-label="Back to Library" onClick={onBack}>
          <Icon name="back" /> <span className="wide-only">Library</span>
        </button>
        <h1 title={`${h('White')} vs. ${h('Black')}`}>
          {phone ? `vs. ${h(NAME[other(r.side)])}` : `${h('White')} vs. ${h('Black')}`}
        </h1>
        {r.control && <span className="chip">{r.control}</span>}
        <span role="status" className={status === 'Review complete' ? 'badge done' : failed ? 'progress failed' : 'progress'}>
          {status === 'Review complete' && <Icon name="verified" />}
          {status}
        </span>
        <span className="gap" />
        <button className="export" aria-label="Export PGN" onClick={() => saveFile('game.pgn', makePgn(r.game))}>
          <Icon name="download" className="accent" /> <span className="wide-only">Export PGN</span>
        </button>
      </div>
      <div className="body">
        <section className="card board-card" aria-label="Board">
          {player(other(bottom))}
          <Board
            ply={shown}
            bottom={bottom}
            arrows={replay ? [] : arrows}
            grade={label && !before && !replay ? { label, provisional } : undefined}
            score={(replay ? r.scores.get(at) : score) ?? null}
            animate={animate}
            // Each move rests briefly before the next one.
            slideMs={replay ? replay.pace * 0.9 : undefined}
            disabled={!!replay}
            onMove={(uci) => vary(r.branch ? r.origin : before ? n - 1 : n, follow(shown, [uci]).ply)}
          />
          {player(bottom)}
          <div className="row controls">
            <Nav label="First position" keys="Home" icon="first" disabled={!n && !r.branch} onClick={() => seek(0)} />
            <Nav
              label="Previous turning point"
              keys="Ctrl+Left"
              icon="previousTurn"
              turn
              disabled={r.jump(-1) === undefined}
              onClick={() => step(-1, true)}
            />
            <Nav label="Previous move" keys="Left" icon="previous" wide disabled={!n} onClick={() => step(-1)} />
            <Nav label="Next move" keys="Right" icon="next" wide primary disabled={n === last} onClick={() => step(1)} />
            <Nav
              label="Next turning point"
              keys="Ctrl+Right"
              icon="nextTurn"
              turn
              disabled={r.jump(1) === undefined}
              onClick={() => step(1, true)}
            />
            <Nav
              label="Last position"
              keys="End"
              icon="last"
              disabled={n === last && !r.branch}
              onClick={() => seek(last)}
            />
            <span className="gap" />
            <button
              aria-label={before ? 'After move' : 'Before move'}
              aria-pressed={before}
              disabled={!n || !!r.branch}
              onClick={toggle}
            >
              <Icon name="history" className="accent" />
              <span className="wide-only">{before ? 'After move' : 'Before move'}</span> <kbd>B</kbd>
            </button>
            <button aria-label="Flip board" title="Flip board (F)" onClick={flip}>
              <Icon name="flip" /> <kbd>F</kbd>
            </button>
          </div>
        </section>
        <div className="panel">
          <section className="card">
            <div className="row wrap">
              <h2>
                <Icon name="chart" className="accent" /> Match momentum
              </h2>
              <span className="gap" />
              <span className="score" title="Positive favors White, negative favors Black">
                {score ? display(score) : '—'}
              </span>
            </div>
            <Momentum review={r} focus={before ? n - 1 : n} onSelect={seek} />
          </section>
          <div className="segments tabs" role="tablist" aria-label="Review" onKeyDown={onTabKey}>
            {tab('summary', phone ? 'Summary' : 'Game summary', overview)}
            {tab('moves', 'Move-by-move', !overview)}
          </div>
          <div id="review-panel" className="panel" role="tabpanel" aria-labelledby={overview ? 'summary-tab' : 'moves-tab'}>
            {overview ? (
              <Summary
                review={r}
                progress={progress}
                failed={failed}
                onSelect={leave}
                onClose={() => leave()}
              />
            ) : (
              <>
                <section className="card coach" aria-label="Move review">
                  <div className="row wrap">
                    <h2 className="move">{r.branch ? 'Variation' : n ? r.moves[n] : 'Starting position'}</h2>
                    {label && (
                      <Badge tone={GRADES[label]} grade={label} provisional={provisional}>
                        {label}
                      </Badge>
                    )}
                    <span className="gap" />
                    {label && best && played && (
                      <span className="muted mono">
                        {display(best)} → {display(played)}
                      </span>
                    )}
                  </div>
                  {!r.branch && r.openings[n] && <p className="muted opening">{r.openings[n]}</p>}
                  <p>{takeaway}</p>
                  {!r.branch && provisional && !failed && <p className="muted">Checking why…</p>}
                  {!r.branch && why && why.text.length > 0 && <p className="why">{why.text.join(' ')}</p>}
                  {((!r.branch && !!why?.demos.length) || r.branch) && (
                    <div className="row wrap">
                      {r.branch ? (
                        <button className="primary" onClick={() => seek(n, 'cut')}>
                          <Icon name="back" /> Return to game
                        </button>
                      ) : (
                        why!.demos.map((demo) => (
                          <button key={demo.label} onClick={() => show(demo)}>
                            <Icon name="play" className="accent" /> {demo.label}
                          </button>
                        ))
                      )}
                    </div>
                  )}
                  <div className="footer">
                    {!r.branch && preferredSan && !settled && (
                      <div className="row wrap">
                        <span className="legend">
                          Best: <b className="best">{preferredSan}</b>
                        </span>
                        <span className="legend played">
                          Played: <b style={{ color: label ? GRADES[label].ink : undefined }}>{r.san(n)}</b>
                        </span>
                      </div>
                    )}
                    <div className="extras">
                      <Popular ply={r.branch ?? r.positions[start]} games={games} />
                      <button className="quiet" aria-expanded={details} onClick={() => setDetails(!details)}>
                        <Icon name="think" className="accent" /> Engine details
                      </button>
                      {details && (
                        <div className="facts">
                          <dl>
                            <Fact label="Engine">{r.settings || status}</Fact>
                            {source && (
                              <>
                                <Fact label="Depth">{source.depth}</Fact>
                                <Fact label="Line">{sanLine(r.branch ?? r.positions[start], source.pv) || '—'}</Fact>
                                <Fact label="White wins / draws / losses">{source.wdl.join(' / ')} per 1000</Fact>
                              </>
                            )}
                            {source && !!n && played && !r.branch && (
                              <Fact label="Played">
                                {display(played)} · depth {played.depth}
                              </Fact>
                            )}
                          </dl>
                          {!r.branch && !!source?.pv.length && (
                            <button onClick={() => vary(start, follow(r.positions[start], source.pv).ply)}>
                              Explore engine line
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </section>
                <section className="card moves-card">
                  <div className="row bar">
                    <h2>{phone ? 'Moves' : 'Move list'}</h2>
                    <span className="gap" />
                    <span className="muted mono">
                      {n} / {last} plies{checked && ` · ${checked}`}
                    </span>
                  </div>
                  <Moves review={r} onSelect={select} />
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

/** One labelled line in a block of facts. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The move most often played from this position in the library's games. */
function Popular({ ply, games }: { ply: Ply; games: () => ArchiveGame[] }) {
  const [results] = useState(() => new Map<string, string>());
  const [pending, setPending] = useState(false);
  const closed = useRef(new AbortController());
  useEffect(() => {
    const control = (closed.current = new AbortController());
    return () => control.abort();
  }, []);
  const key = ply.keys.at(-1)!;

  async function lookUp() {
    if (results.has(key)) return;
    const { signal } = closed.current;
    setPending(true);
    try {
      const counts = await archiveCounts(games(), key, signal);
      const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
      results.set(key, summary(counts, total, 'Loaded Chess.com games'));
      setPending(false);
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  const result = results.get(key) ?? (pending ? 'Looking up moves…' : '');
  // "e4, d4 · 50% of 4 games · Loaded Chess.com games". With no games there is no move to pick out.
  const [moves, ...rest] = result.split(' · ');

  return (
    <>
      <button className="quiet" disabled={pending} onClick={lookUp}>
        <Icon name="trend" className="accent" /> Most played move
      </button>
      {/* The result's own element is always there, so a screen reader announces what appears in it. */}
      <div className={result ? 'facts' : undefined}>
        <div className="fact">
          {result && <span className="label">Most played</span>}
          <span aria-live="polite">
            {rest.length > 1 ? <b>{moves}</b> : moves}
            {rest.map((part) => ` · ${part}`)}
          </span>
        </div>
      </div>
    </>
  );
}

interface NavProps {
  label: string;
  keys: string;
  icon: IconName;
  disabled: boolean;
  primary?: boolean;
  /** Shows the shortcut on the button. */
  wide?: boolean;
  /** Goes to a turning point. Phones have room to say so. */
  turn?: boolean;
  onClick: () => void;
}

function Nav({ label, keys, icon, disabled, primary, wide, turn, onClick }: NavProps) {
  return (
    <button
      className={`nav${primary ? ' primary' : ''}${turn ? ' turn' : ''}`}
      aria-label={label}
      title={`${label} (${keys})`}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
      {turn && <span className="phone-only">Turning point</span>}
      {wide && <kbd>{keys === 'Left' ? '←' : '→'}</kbd>}
    </button>
  );
}

interface PlayerProps {
  name: string;
  rating: string;
  color: Color;
  seconds: number | null;
  /** The game result, shown only for the reviewing player. */
  result: string;
}

function Player({ name, rating, color, seconds, result }: PlayerProps) {
  const outcome: keyof typeof RESULT_TONES | '' =
    result === '1/2-1/2' ? 'Draw' : result === '*' ? '' : (result === '1-0') === (color === 'white') ? 'Win' : 'Loss';
  const pad = (value: number) => String(Math.floor(value)).padStart(2, '0');
  return (
    <div className="row player">
      <span className={`seat ${color}`} aria-hidden="true" />
      <span className="heading">{name}</span>
      <span className="muted mono">{rating}</span>
      {outcome && (
        <Badge tone={RESULT_TONES[outcome]}>
          {result.replaceAll('-', '–')} {outcome}
        </Badge>
      )}
      <span className="gap" />
      <span className="muted mono side">{NAME[color]}</span>
      <span className="chip time">{seconds === null ? '–:––' : `${pad(seconds / 60)}:${pad(seconds % 60)}`}</span>
    </div>
  );
}
