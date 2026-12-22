import type { Key } from '@lichess-org/chessground/types';
import { parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';

import { Board } from './Board.tsx';
import { attempt, DIFFICULTIES, type Difficulty, Lichess, type Puzzle } from './puzzles.ts';
import { Shell } from './ui.tsx';

// Shared, so the cooldown outlasts the screen.
const lichess = new Lichess();

export function Puzzles({ onBack }: { onBack: () => void }) {
  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const [difficulty, setDifficulty] = useState<Difficulty>('Normal');
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('Play today’s puzzle or choose a difficulty for a random one.');
  /** Counts wrong moves since the last status change, to restart the flash. */
  const [wrong, setWrong] = useState(0);
  /** The puzzle a hint was asked for. Every correct move makes a new one, which clears the hint. */
  const [hinted, setHinted] = useState<Puzzle | null>(null);
  const control = useRef<AbortController | null>(null);
  useEffect(() => () => control.current?.abort(), []);

  function report(message: string) {
    setWrong(0);
    setStatus(message);
  }

  function load(wanted: Difficulty | null) {
    const { signal } = (control.current = new AbortController());
    setLoading(true);
    report('Loading puzzle…');
    lichess.puzzle(wanted, signal).then(
      (loaded) => {
        if (signal.aborted) return;
        setLoading(false);
        setPuzzle(loaded);
        report(loaded.title);
      },
      (error: Error) => {
        if (signal.aborted) return;
        setLoading(false);
        report(error.message);
      },
    );
  }

  const solved = !!puzzle && puzzle.index === puzzle.solution.length;
  // The player sits at the bottom: whoever was to move when the puzzle started.
  const side = puzzle?.side;
  const color = side === 'white' ? 'White' : 'Black';

  const from = puzzle && !solved ? puzzle.solution[puzzle.index].slice(0, 2) : undefined;
  const hint = hinted === puzzle ? from : undefined;

  function showHint() {
    setHinted(puzzle);
    report(`Hint: move the ${puzzle!.ply.pos.board.get(parseSquare(from!)!)!.role} on ${from}.`);
  }

  function play(uci: string) {
    const next = attempt(puzzle!, uci);
    if (!next) {
      setWrong(wrong + 1);
      setStatus('Incorrect move. Try again.');
      return false;
    }
    setPuzzle(next);
    report(`${next.title} · ${next.index === next.solution.length ? 'Solved!' : 'Correct. Find the next move.'}`);
  }

  return (
    <Shell onBack={onBack} training>
      <main className="workspace">
        <div className="row wrap">
          <button onClick={onBack}>← Library</button>
          <h1>Training Puzzles</h1>
          <span className="gap" />
          <button disabled={loading} onClick={() => load(null)}>
            Play daily puzzle
          </button>
        </div>
        <div className="row wrap">
          <label className="row">
            Random puzzle difficulty
            <select value={difficulty} onChange={(event) => setDifficulty(event.target.value as Difficulty)}>
              {DIFFICULTIES.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
          <span className="gap" />
          <button className="primary" disabled={loading} onClick={() => load(difficulty)}>
            Play random puzzle
          </button>
        </div>
        <h2>{!puzzle ? 'Find the best move' : solved ? `Solved! You played ${color}.` : `${color} to move`}</h2>
        <p role="status">
          <span key={wrong} className={wrong ? 'wrong' : undefined}>
            {status}
          </span>
        </p>
        {from && (
          <div className="row">
            <button disabled={loading || !!hint} onClick={showHint}>
              Hint
            </button>
          </div>
        )}
        {puzzle && (
          <Board
            ply={puzzle.ply}
            bottom={puzzle.side}
            arrows={[]}
            hint={hint as Key | undefined}
            animate={false}
            disabled={loading || solved}
            onMove={play}
          />
        )}
      </main>
    </Shell>
  );
}
