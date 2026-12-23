import type { Color } from 'chessops/types';
import { Fragment, useMemo, useState } from 'react';

import { explain } from './explain.ts';
import { Icon } from './icons.tsx';
import type { Grade, Review } from './review.ts';
import { accuracy, graded, moments } from './summary.ts';
import { Badge, GRADES } from './ui.tsx';

const SIDES = ['white', 'black'] as const;
const NAMES = { white: 'White', black: 'Black' } as const;
/** Grades that only get a row when a move earned one. */
const RARE: ReadonlySet<Grade> = new Set<Grade>(['Allows mate', 'Missed mate', 'Found mate']);

interface Props {
  review: Review;
  /** How much of the analysis is done, from 0 to 1. */
  progress: number;
  /** Whether the analysis stopped early. */
  failed: boolean;
  onSelect: (n: number) => void;
  onClose: () => void;
}

/** How the whole game went, before looking at single moves. */
export function Summary({ review: r, progress, failed, onSelect, onClose }: Props) {
  return (
    <section className="card summary" aria-label="Game summary">
      <div className="row">
        <h2>
          <Icon name="factCheck" className="accent" /> Game summary
        </h2>
        <span className="gap" />
        <button className="primary" onClick={onClose}>
          {r.cursor || r.branch ? 'Back to moves' : 'Start review'} <Icon name="forward" />
        </button>
      </div>
      {r.complete ? (
        <Results review={r} onSelect={onSelect} />
      ) : failed ? (
        <div className="state stopped">
          <Icon name="warning" />
          <p>Accuracy is unavailable because the analysis stopped. You can still replay and export the game.</p>
        </div>
      ) : (
        <div className="state">
          <progress aria-label="Analysis progress" value={progress} />
          <p className="muted">
            Stockfish is checking every move. You can start now, and the accuracy will be here when it finishes.
          </p>
        </div>
      )}
    </section>
  );
}

function Results({ review: r, onSelect }: { review: Review; onSelect: (n: number) => void }) {
  const [open, setOpen] = useState<{ grade: Grade; color: Color } | null>(null);
  const { scores, rows, key } = useMemo(
    () => ({
      scores: { white: accuracy(r, 'white'), black: accuracy(r, 'black') },
      rows: graded(r, Object.keys(GRADES) as Grade[]).filter(
        ({ grade, white, black }) => !RARE.has(grade) || white.length || black.length,
      ),
      key: moments(r).map((n) => {
        const { best, played } = r.verified.get(n)!;
        const grade = r.labels.get(n)!;
        const { text } = explain(r.positions[n - 1], r.positions[n], { best, played }, r.replies(n), grade, r.side);
        return { n, grade, reason: text[0] };
      }),
    }),
    // The opening book can arrive after the analysis, and changes grades.
    [r, r.openings],
  );
  const name = (color: Color) => r.game.headers.get(NAMES[color]) ?? NAMES[color];

  return (
    <>
      <div className="grades">
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="wide-only">Classification</span>
                <span className="phone-only">Class</span>
              </th>
              {SIDES.map((color) => (
                <th key={color} scope="col" title={name(color)}>
                  <span className={`dot ${color}`} aria-hidden="true" />
                  {name(color)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="accuracy">
              <th scope="row" title="How well each player's moves held on to their chances, compared with Stockfish's">
                Accuracy
              </th>
              {SIDES.map((color) => (
                <td key={color} className="figure">
                  {scores[color] === null ? '—' : `${Math.round(scores[color])}%`}
                </td>
              ))}
            </tr>
            {rows.map(({ grade, ...moves }) => (
              <Fragment key={grade}>
                <tr>
                  <th scope="row">
                    <Badge tone={GRADES[grade]} grade={grade}>
                      {grade}
                    </Badge>
                  </th>
                  {SIDES.map((color) => {
                    const shown = open?.grade === grade && open.color === color;
                    const count = moves[color].length;
                    return (
                      <td key={color}>
                        {count ? (
                          <button
                            aria-label={`${grade}, ${NAMES[color]}: ${count}`}
                            aria-expanded={shown}
                            onClick={() => setOpen(shown ? null : { grade, color })}
                          >
                            {count}
                          </button>
                        ) : (
                          <span className="muted mono">0</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
                {open?.grade === grade && (
                  <tr>
                    <td colSpan={3}>
                      <div className="row wrap picks">
                        {moves[open.color].map((n) => (
                          <button key={n} onClick={() => onSelect(n)}>
                            {r.moves[n]}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Key moments</h3>
      {key.length ? (
        <ol className="moments">
          {key.map(({ n, grade, reason }) => (
            <li key={n}>
              <button onClick={() => onSelect(n)}>
                <span className="row">
                  <span className={`dot ${r.positions[n - 1].pos.turn}`} aria-hidden="true" />
                  <b>{r.moves[n]}</b>
                  <Badge tone={GRADES[grade]} grade={grade}>
                    {grade}
                  </Badge>
                  <Icon name="forward" className="accent" />
                </span>
                {reason && <span className="muted">{reason}</span>}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="muted">No single move swung this game.</p>
      )}
    </>
  );
}
