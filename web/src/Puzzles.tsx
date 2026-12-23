import type { Key } from '@lichess-org/chessground/types';
import { parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';

import { Board } from './Board.tsx';
import { Icon, type IconName } from './icons.tsx';
import {
  attempt,
  DIFFICULTIES,
  type Difficulty,
  finished,
  Lichess,
  NEW_SESSION,
  type Puzzle,
  record,
  restart,
  step,
} from './puzzles.ts';
import { still } from './ui.tsx';

/** Time between moves while the solution plays. */
const STEP_MS = 900;
/** How long a correct move stands before the opponent replies, and how long moves take to slide. */
const REPLY_MS = 500;
const SLIDE_MS = 250;

// These outlast the screen: the cooldown, the session's counts, and the puzzle to return to.
const lichess = new Lichess();
let session = NEW_SESSION;
let kept: { puzzle: Puzzle; shown: boolean } | null = null;

export function Puzzles() {
  const [puzzle, setPuzzle] = useState<Puzzle | null>(() => kept && (kept.shown ? restart(kept.puzzle) : kept.puzzle));
  const [difficulty, setDifficulty] = useState<Difficulty>(puzzle?.difficulty ?? 'Normal');
  /** The kind of puzzle being loaded. */
  const [wanted, setWanted] = useState<Difficulty | null>(puzzle?.difficulty ?? null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ text: string; icon?: IconName; bad?: boolean }>({ text: '' });
  /** Counts wrong moves since the last status change, to restart the flash. */
  const [wrong, setWrong] = useState(0);
  /** The puzzle a hint was asked for. Every correct move makes a new one, which clears the hint. */
  const [hinted, setHinted] = useState<Puzzle | null>(null);
  /** Whether the solution is playing or has played. */
  const [shown, setShown] = useState(false);
  const control = useRef<AbortController | null>(null);
  const playing = useRef(0);
  useEffect(() => {
    if (!puzzle) load(null);
    return () => {
      control.current?.abort();
      clearTimeout(playing.current);
    };
  }, []);
  /** Whether the opponent is about to reply. The player has every other move, starting with the first. */
  const replying = !!puzzle && !shown && !finished(puzzle) && puzzle.index % 2 === 1;
  useEffect(() => {
    // Coming back finds the reply already played.
    kept = puzzle && { puzzle: replying ? step(puzzle) : puzzle, shown };
  }, [puzzle, shown]);

  /** Shows a message under the objective. */
  function report(text: string, icon?: IconName) {
    setWrong(0);
    setStatus({ text, icon });
  }

  /** Shows that something went wrong. */
  function fail(text: string) {
    setStatus({ text, icon: 'close', bad: true });
  }

  /** Puts a puzzle on the board, ready to solve. */
  function begin(next: Puzzle) {
    clearTimeout(playing.current);
    setPuzzle(next);
    setShown(false);
    setHinted(null);
    report('');
  }

  function load(kind: Difficulty | null) {
    control.current?.abort();
    const { signal } = (control.current = new AbortController());
    if (replying) {
      clearTimeout(playing.current);
      setPuzzle(step(puzzle));
    }
    setWanted(kind);
    setLoading(true);
    report('Loading puzzle…', 'refresh');
    lichess.puzzle(kind, signal).then(
      (loaded) => {
        if (signal.aborted) return;
        setLoading(false);
        begin(loaded);
      },
      (error: Error) => {
        if (signal.aborted) return;
        setLoading(false);
        setWrong(0);
        fail(error.message);
      },
    );
  }

  function count(event: Parameters<typeof record>[2]) {
    session = record(session, puzzle!.id, event);
  }

  const over = !!puzzle && finished(puzzle);
  // The player sits at the bottom: whoever was to move when the puzzle started.
  const color = puzzle?.side === 'black' ? 'Black' : 'White';
  const from = puzzle && !over && !shown ? puzzle.solution[puzzle.index].slice(0, 2) : undefined;
  const hint = hinted === puzzle ? from : undefined;

  function showHint() {
    count('miss');
    setHinted(puzzle);
    report(`Hint: move the ${puzzle!.ply.pos.board.get(parseSquare(from!)!)!.role} on ${from}.`, 'hint');
  }

  function showSolution() {
    clearTimeout(playing.current);
    count('shown');
    setShown(true);
    report('');
    const next = (current: Puzzle) => {
      const moved = step(current);
      setPuzzle(moved);
      if (!finished(moved)) playing.current = window.setTimeout(next, STEP_MS, moved);
    };
    next(puzzle!);
  }

  function play(uci: string) {
    const next = attempt(puzzle!, uci);
    if (!next) {
      count('miss');
      setWrong(wrong + 1);
      fail('Incorrect move. Try again.');
      return false;
    }
    // The player's move stands for a moment, and then the opponent replies.
    const mine = step(puzzle!);
    setPuzzle(mine);
    if (finished(mine)) {
      count('solved');
      report('');
      return;
    }
    report('Correct!', 'verified');
    playing.current = window.setTimeout(() => {
      setPuzzle(next);
      if (finished(next)) count('solved');
      report(finished(next) ? '' : 'Correct. Find the next move.', 'verified');
    }, REPLY_MS);
  }

  // While loading, the switch shows what is on its way.
  const kind = loading || !puzzle ? wanted : puzzle.difficulty;
  const title = !puzzle ? 'Training puzzle' : over ? (shown ? 'Solution' : 'Solved!') : 'Find the best move';
  const solving = !!puzzle && !shown && !over;
  const advice = !puzzle
    ? 'Puzzles come from Lichess and need an internet connection.'
    : shown
      ? over
        ? 'That was the winning line. Retry to play it yourself.'
        : 'Playing the solution…'
      : over
        ? `You found the winning line for ${color}.`
        : `Move a piece on the board, or use Hint to see which one to move.`;

  return (
    <main className="workspace training">
      <div className="row wrap titlebar">
        <h1>Training Puzzles</h1>
        {puzzle && (
          <span className="badge source">
            <Icon name={puzzle.difficulty ? 'shuffle' : 'today'} />
            {puzzle.difficulty ? `Random · ${puzzle.difficulty}` : 'Daily puzzle'}
          </span>
        )}
        <span className="gap" />
        <div className="segments" role="group" aria-label="Puzzle type">
          <button aria-pressed={!kind} disabled={loading} onClick={() => load(null)}>
            Daily
          </button>
          <button aria-pressed={!!kind} disabled={loading} onClick={() => load(difficulty)}>
            Random
          </button>
        </div>
        <label className="field">
          <span className="wide-only">Difficulty:</span>
          <select
            aria-label="Random puzzle difficulty"
            value={difficulty}
            onChange={(event) => setDifficulty(event.target.value as Difficulty)}
          >
            {DIFFICULTIES.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        <button
          className="primary"
          aria-label="Next puzzle"
          disabled={loading}
          title="Load a random puzzle"
          onClick={() => load(difficulty)}
        >
          <Icon name="skip" />
          <span className="wide-only">Next puzzle</span>
          <span className="phone-only">Next</span>
        </button>
      </div>
      <div className="body puzzle">
        <section className="card board-card" aria-label="Puzzle board">
          <div className="row">
            <span className={`dot ${color.toLowerCase()}`} aria-hidden="true" />
            <h2>{!puzzle ? 'No puzzle loaded' : over ? `You played ${color}` : `${color} to move`}</h2>
            <span className="gap" />
            {puzzle && <span className="chip">Rating {puzzle.rating}</span>}
          </div>
          {puzzle ? (
            <Board
              ply={puzzle.ply}
              bottom={puzzle.side}
              arrows={[]}
              hint={hint as Key | undefined}
              animate={(shown || puzzle.index > 0) && !still()}
              slideMs={SLIDE_MS}
              disabled={loading || over || shown || replying}
              onMove={play}
            />
          ) : (
            <div className="board-area">
              <div className="board blank" />
            </div>
          )}
        </section>
        <div className="panel">
          <section className="card objective" aria-label="Puzzle">
            <div className="row">
              <h2>
                <Icon name="think" className="accent" /> {title}
              </h2>
              <span className="gap" />
              {over && puzzle.theme && <span className="theme">{puzzle.theme}</span>}
            </div>
            {/* Phones leave out how to move, to keep the buttons near the board. */}
            <p className={solving ? 'muted wide-only' : 'muted'}>{advice}</p>
            <p role="status" className={status.text ? `notice${status.bad ? ' bad' : ''}` : undefined}>
              {status.text && (
                <>
                  {status.icon && <Icon name={status.icon} />}
                  <span key={wrong} className={wrong ? 'wrong' : undefined}>
                    {status.text}
                  </span>
                </>
              )}
            </p>
            {puzzle && (
              <div className="row wrap footer">
                {!over && !shown && (
                  <>
                    <button disabled={loading || replying || !!hint} onClick={showHint}>
                      <Icon name="hint" className="accent" /> Hint
                    </button>
                    <button aria-label="Show solution" disabled={loading} onClick={showSolution}>
                      <Icon name="show" className="accent" />
                      <span className="wide-only">Show solution</span>
                      <span className="phone-only">Solution</span>
                    </button>
                  </>
                )}
                <button
                  className="quiet"
                  disabled={loading || (puzzle.index === 0 && !shown)}
                  onClick={() => begin(restart(puzzle))}
                >
                  <Icon name="retry" /> Retry
                </button>
              </div>
            )}
          </section>
          <section className="card session-card" aria-label="This session">
            <h2>This session</h2>
            <dl className="session">
              <div title="Puzzles you finished yourself">
                <dt>Solved</dt>
                <dd>{session.solved}</dd>
              </div>
              <div title="Solved in a row with no wrong move, hint or solution">
                <dt>Streak</dt>
                <dd>{session.streak}</dd>
              </div>
              <div title="Share of puzzles solved with no wrong move, hint or solution">
                <dt>Accuracy</dt>
                <dd>{session.tried ? `${Math.round((session.clean / session.tried) * 100)}%` : '—'}</dd>
              </div>
            </dl>
          </section>
        </div>
      </div>
    </main>
  );
}
