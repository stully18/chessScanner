import { useEffect, useMemo, useRef, useState } from 'react';

import { Archive, type ArchiveGame, dayMonths, merge, playerKey, type Row, row } from './archive.ts';
import { Icon } from './icons.tsx';
import { OpenGame } from './OpenGame.tsx';
import { parse, Review, sideFor } from './review.ts';
import { type Account, Badge, RESULT_TONES, saveFile, usePhone } from './ui.tsx';

interface Props {
  onOpen: (review: Review, games: () => ArchiveGame[]) => void;
  onAccount: (account: Account | undefined) => void;
  /** Whether a phone shows the username box of a loaded player. */
  renaming: boolean;
  onRenaming: (renaming: boolean) => void;
}

const RESULTS = ['Win', 'Draw', 'Loss', 'Unknown'];
const SPEEDS = ['bullet', 'blitz', 'rapid', 'daily', 'classical'];
const archive = new Archive();

export function Library({ onOpen, onAccount, renaming, onRenaming }: Props) {
  const phone = usePhone();
  const [name, setName] = useState(() => new URLSearchParams(location.search).get('player') ?? '');
  const [player, setPlayer] = useState('');
  const [months, setMonths] = useState<string[]>([]);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, ArchiveGame[]>>(new Map());
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [result, setResult] = useState('');
  const [side, setSide] = useState('');
  const [speed, setSpeed] = useState('');
  const [opponent, setOpponent] = useState('');
  const [more, setMore] = useState(false);
  const [status, setStatus] = useState('');
  const [failed, setFailed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const submit = useRef<HTMLButtonElement>(null);
  const submitted = useRef(false);
  const active = useRef<AbortController | null>(null);
  // An open review reads this later, so it includes months that arrive after the game opened.
  const latest = useRef(loaded);
  latest.current = loaded;
  const records = () => [...latest.current.values()].flat();

  /** Shows how things stand, styled as an alert when something went wrong. */
  function say(message: string, wrong = false) {
    setStatus(message);
    setFailed(wrong);
  }

  /** Runs one load at a time. Starting another abandons the last one and its results. */
  function run(message: string, task: (signal: AbortSignal) => Promise<string>) {
    active.current?.abort();
    const { signal } = (active.current = new AbortController());
    say(message);
    task(signal).then(
      (done) => signal.aborted || say(done),
      (error: Error) => signal.aborted || say(`Incomplete · ${error.message}`, true),
    );
  }

  /** Loads the newest months first, and stops once there are `enough` games. */
  async function load(who: string, wanted: string[], signal: AbortSignal, enough = Infinity, refresh = false) {
    let count = 0;
    for (const [i, m] of wanted.entries()) {
      say(`Loading ${m}…`);
      const games = await archive.games(who, m, refresh && i === 0, signal);
      signal.throwIfAborted();
      setLoaded((current) => new Map(current).set(m, games));
      count += games.length;
      if (count >= enough) break;
    }
    return 'Archive ready · Recent games may be delayed.';
  }

  function loadPlayer(name: string) {
    let key: string;
    try {
      key = playerKey(name);
    } catch (error) {
      say((error as Error).message, true);
      return;
    }
    const changed = key !== player.toLowerCase();
    if (changed) {
      setLoaded(new Map());
      setMonths([]);
      setMonth('');
      setDay('');
    }
    setName(name.trim());
    setPlayer(name.trim());
    const url = new URL(location.href);
    url.searchParams.set('player', key);
    history.replaceState(history.state, '', url);
    run('Loading archives…', async (signal) => {
      const found = await archive.months(key, true, signal).catch((error) => {
        // The name may be misspelled, so offer to fix it.
        if (changed && !signal.aborted) onRenaming(true);
        throw error;
      });
      signal.throwIfAborted();
      onRenaming(false);
      setMonths(found);
      setMonth((current) => current || found[0] || '');
      return found.length ? load(key, found, signal, Math.max(12, Math.floor(innerHeight / 34)), true) : 'No archived games.';
    });
  }

  useEffect(() => {
    if (name) loadPlayer(name);
    return () => active.current?.abort();
  }, []);

  // The first visit's form moves into the title row, so give focus back. A phone hides the form there.
  useEffect(() => {
    if (player && submitted.current) submit.current?.focus();
  }, [!player]);

  function loadMonths(wanted: string[]) {
    if (wanted.length) run('Loading archives…', (signal) => load(player, wanted, signal));
  }

  const missing = months.filter((m) => !loaded.has(m));

  function chooseDay(value: string) {
    setDay(value);
    if (value) {
      const wanted = dayMonths(value);
      loadMonths(missing.filter((m) => wanted.has(m)));
    }
  }

  const games = useMemo(() => merge(loaded.values()), [loaded]);
  const all = useMemo(() => games.map((game) => row(game, player.toLowerCase())), [games, player]);
  const rating = all.find((r) => r.rating !== '—')?.rating;
  useEffect(() => onAccount(player ? { name: player, rating } : undefined), [player, rating]);
  const sought = opponent.trim().toLowerCase();
  const rows = useMemo(
    () =>
      all.filter(
        (r) =>
          r.finished.startsWith(day) &&
          r.opponent.toLowerCase().includes(sought) &&
          (!result || r.result === result) &&
          (!side || r.side === side) &&
          (!speed || r.speed === speed),
      ),
    [all, day, sought, result, side, speed],
  );

  function open({ game: record, problem }: Row) {
    if (problem) {
      say(problem, true);
      return;
    }
    try {
      const [game] = parse(record.pgn!);
      for (const [header, { rating } = {}] of [['WhiteElo', record.white], ['BlackElo', record.black]] as const) {
        if (rating !== undefined) game.headers.set(header, String(rating));
      }
      const review = new Review(game, sideFor(game, player) ?? 'white');
      if (record.time_class) {
        review.control = `${record.time_class[0].toUpperCase()}${record.time_class.slice(1)}  ${review.control}`;
      }
      onOpen(review, records);
    } catch (error) {
      say((error as Error).message, true);
    }
  }

  const count = (wanted: Row['result']) => rows.filter((r) => r.result === wanted).length;
  const [wins, draws, losses] = [count('Win'), count('Draw'), count('Loss')];
  const decided = wins + draws + losses;
  const list = [...loaded.keys()].sort().reverse().join(', ');
  const usernameForm = (
    <form
      className="row"
      onSubmit={(event) => {
        event.preventDefault();
        submitted.current = true;
        loadPlayer(name);
      }}
    >
      <label className="field">
        <Icon name="person" />
        <input
          aria-label="Chess.com username"
          placeholder="Chess.com username"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <button ref={submit} className={player ? '' : 'primary'}>
        {player && name.trim().toLowerCase() === player.toLowerCase() ? (
          <>
            <Icon name="refresh" className="accent" /> Refresh
          </>
        ) : (
          'Load games'
        )}
      </button>
    </form>
  );
  const importer = (
    <button className={player ? 'primary' : ''} onClick={() => dialog.current!.showModal()}>
      <Icon name="upload" /> Import PGN
    </button>
  );
  const older = (
    <button className="older" disabled={!missing.length} onClick={() => loadMonths(missing.slice(0, 1))}>
      Load older games
    </button>
  );
  const review = (r: Row) =>
    r.problem ? (
      <span className="muted">{r.problem}</span>
    ) : (
      <button className="primary" aria-label={`Review game against ${r.opponent}, ${r.finished}`}>
        <Icon name="analytics" /> Review
      </button>
    );
  const table = (
    <table aria-label="Recent games">
      <thead>
        <tr>
          {['Finished · local', 'Side', 'Opponent', 'Result', 'Class · Clock', 'Review'].map((title) => (
            <th key={title} scope="col">
              {title}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.game.url ?? i} onClick={() => open(r)}>
            <td className="muted mono finished">{r.finished}</td>
            <td>
              <span className={`dot ${r.side.toLowerCase()}`} aria-hidden="true" /> {r.side}{' '}
              <span className="muted mono">{r.rating}</span>
            </td>
            <td>
              <b>{r.opponent}</b> <span className="muted mono">{r.theirRating}</span>
            </td>
            <td>
              <Badge tone={RESULT_TONES[r.result]}>{r.result}</Badge>
            </td>
            <td className="muted mono">
              {r.speed} · {r.clock}
            </td>
            <td>{review(r)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  const cards = (
    <ul aria-label="Recent games">
      {rows.map((r, i) => (
        <li key={r.game.url ?? i} className="card" onClick={() => open(r)}>
          <div className="row">
            <b className="heading">{r.opponent}</b>
            <span className="muted mono">{r.theirRating}</span>
            <span className="gap" />
            <Badge tone={RESULT_TONES[r.result]}>{r.result}</Badge>
          </div>
          <div className="row muted">
            <span className={`dot ${r.side.toLowerCase()}`} aria-hidden="true" />
            <span>
              {r.side} ({r.rating})
            </span>
            <span className="gap" />
            <span className="mono finished">{r.finished}</span>
          </div>
          <div className="row footer">
            <span className="muted mono">
              {r.speed} · {r.clock}
            </span>
            <span className="gap" />
            {review(r)}
          </div>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <main className="workspace library">
        {player ? (
          <div className="row wrap titlebar">
            <h1>{phone ? 'Recent games' : `${player} / Recent games`}</h1>
            <span className="muted mono" title={list}>
              {games.length} games · {!phone && 'Loaded '}
              {loaded.size}/{months.length}&nbsp;months
              {!phone && loaded.size === 1 && ` · ${list}`}
            </span>
            {phone ? (
              <>
                {renaming && usernameForm}
                <button className="square" aria-label="Refresh games" onClick={() => loadPlayer(player)}>
                  <Icon name="refresh" className="accent" />
                </button>
                {importer}
              </>
            ) : (
              <div className="row actions">
                {usernameForm}
                {importer}
              </div>
            )}
          </div>
        ) : (
          <section className="card welcome">
            <h1>Review your Chess.com games</h1>
            <p className="muted">
              Enter a username to load public games, or import a PGN. Stockfish runs on this device, so your games are
              never uploaded.
            </p>
            {usernameForm}
            {importer}
          </section>
        )}
        {player && (
          <>
            <section className="stats" aria-label="Summary of the games shown">
              <div className="card stat">
                <span className="label">
                  Games shown <Icon name="games" className="accent" />
                </span>
                <span className="figure">{rows.length}</span>
              </div>
              <div className="card stat record">
                <span className="label">
                  {phone ? 'Record' : 'Win / Draw / Loss'} <Icon name="trend" />
                </span>
                <span>
                  <span className="figure">
                    {wins}W · {draws}D · {losses}L
                  </span>
                  {decided > 0 && <span className="share">{Math.round((wins / decided) * 100)}% won</span>}
                </span>
              </div>
            </section>
            <section className={`card row wrap filters${more ? ' more' : ''}`} aria-label="Filter games">
              <label className="field">
                <Icon name="search" />
                <input
                  type="search"
                  aria-label="Opponent"
                  placeholder="Opponent"
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  value={opponent}
                  onChange={(event) => setOpponent(event.target.value)}
                />
              </label>
              <Choice label="Result" all="All results" options={RESULTS} value={result} onChange={setResult} />
              <Choice label="Color" all="Both sides" options={['White', 'Black']} value={side} onChange={setSide} />
              <Choice label="Time class" className="extra" all="All classes" options={SPEEDS} value={speed} onChange={setSpeed} />
              <input
                type="date"
                className="extra"
                aria-label="Local completion date"
                value={day}
                onChange={(event) => chooseDay(event.target.value)}
              />
              <select
                aria-label="Archive month"
                className="extra mono"
                value={month}
                disabled={!months.length}
                onChange={(event) => {
                  setMonth(event.target.value);
                  loadMonths([event.target.value]);
                }}
              >
                {months.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              {!phone && older}
              <button
                className="extra"
                disabled={!month}
                onClick={() =>
                  run('Downloading…', async (signal) => {
                    const pgn = await archive.pgn(player, month, signal);
                    signal.throwIfAborted();
                    saveFile(`${player}-${month.replace('/', '-')}.pgn`, pgn);
                    return 'Monthly PGN saved.';
                  })
                }
              >
                Monthly PGN
              </button>
              {phone && (
                <button className="quiet toggle" aria-expanded={more} onClick={() => setMore(!more)}>
                  {more ? 'Fewer filters' : 'More filters'}
                  {!more && !!(day || speed) && ` · ${Number(!!day) + Number(!!speed)} on`}
                </button>
              )}
            </section>
          </>
        )}
        <p role="status" className={failed ? 'notice failed' : status && !games.length ? 'notice' : 'muted'}>
          {status}
        </p>
        {player && !games.length && loaded.size > 0 && <p className="card muted empty">No games in the loaded months.</p>}
        {games.length > 0 &&
          (rows.length ? (
            <div className="card games">{phone ? cards : table}</div>
          ) : (
            <p className="card muted empty">
              <Icon name="search" />
              No loaded games match these filters.
            </p>
          ))}
        {phone && missing.length > 0 && older}
      </main>
      <dialog ref={dialog} aria-label="Import PGN" className="card">
        <div className="row">
          <h2>Import PGN</h2>
          <span className="gap" />
          <button onClick={() => dialog.current!.close()}>Close</button>
        </div>
        <OpenGame
          player={player}
          onOpen={(review) => {
            dialog.current!.close();
            onOpen(review, records);
          }}
        />
      </dialog>
    </>
  );
}

interface ChoiceProps {
  label: string;
  className?: string;
  all: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
}

function Choice({ label, className, all, options, value, onChange }: ChoiceProps) {
  return (
    <select aria-label={label} className={className} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{all}</option>
      {options.map((option) => (
        <option key={option}>{option}</option>
      ))}
    </select>
  );
}
