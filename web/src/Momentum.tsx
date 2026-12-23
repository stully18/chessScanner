import { useEffect, useRef, useState } from 'react';

import { display, type Review, type Score, TURNS } from './review.ts';
import { GRADES, usePhone } from './ui.tsx';

const EDGE = 9;
const LEGEND = ['Blunder', 'Best', 'Book'] as const;

const pawns = ({ cp, mate, result }: Score) => {
  if (mate !== null) return result === '0-1' || mate < 0 ? -600 : 600;
  return Math.max(-600, Math.min(600, cp!));
};

export function Momentum({ review, focus, onSelect }: { review: Review; focus: number; onSelect: (n: number) => void }) {
  const phone = usePhone();
  const height = phone ? 78 : 110;
  const middle = height / 2;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(480);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const last = review.moves.length - 1;
  const step = (width - 2 * EDGE) / Math.max(1, last);
  const at = (clientX: number) => {
    const x = clientX - box.current!.getBoundingClientRect().left - EDGE;
    return Math.round(Math.max(0, Math.min(1, x / Math.max(1, width - 2 * EDGE))) * last);
  };
  const points = review.moves.map((_, n) => {
    const score = review.scores.get(n);
    return score && { n, x: EDGE + n * step, y: middle - (pawns(score) * (middle - EDGE)) / 600 };
  });
  // The viewed move is drawn last, on top of its neighbors.
  const dots = points
    .filter((p) => p !== undefined)
    .map((p) => ({ ...p, grade: review.labels.get(p.n), current: p.n === focus }))
    .filter(({ grade, current }) => step >= 5 || current || (grade && TURNS.has(grade)))
    .sort((a, b) => Number(a.current) - Number(b.current));
  const x = EDGE + focus * step;
  const hovered = hover === null ? undefined : review.scores.get(hover);

  return (
    <>
      <div
        ref={box}
        className="plot"
        onClick={(event) => onSelect(at(event.clientX))}
        onMouseMove={(event) => setHover(at(event.clientX))}
        onMouseLeave={() => setHover(null)}
      >
        <svg
          width={width}
          height={height}
          role="img"
          aria-label="Match momentum. Higher favors White. Use the move list to navigate."
        >
          <line x1={EDGE} x2={width - EDGE} y1={middle} y2={middle} stroke="var(--line)" strokeDasharray="4 3" />
          {points.map((p, i) => {
            const before = points[i - 1];
            return (
              p &&
              before && (
                <g key={i}>
                  <path
                    d={`M${before.x} ${middle}V${before.y}L${p.x} ${p.y}V${middle}Z`}
                    fill="var(--accent-strong)"
                    fillOpacity="0.16"
                  />
                  <line x1={before.x} y1={before.y} x2={p.x} y2={p.y} stroke="var(--accent)" strokeWidth="2" />
                </g>
              )
            );
          })}
          <line x1={x} x2={x} y1="4" y2={height - 4} stroke="var(--outline)" strokeDasharray="1 3" />
          {dots.map(({ n, x, y, grade, current }) => (
            <circle
              key={n}
              cx={x}
              cy={y}
              r={current ? 6 : grade && TURNS.has(grade) ? 4 : 3}
              fill={current ? 'var(--surface-raised)' : grade ? GRADES[grade].ink : 'var(--accent)'}
              stroke={current ? 'var(--text)' : undefined}
              strokeWidth="1.5"
            />
          ))}
        </svg>
      </div>
      <div className="row small">
        <span className="muted">
          {hover === null
            ? phone
              ? 'Tap to jump'
              : 'Click any point to jump to move'
            : `${review.moves[hover]}   ${hovered ? display(hovered) : 'Pending'}   ${review.labels.get(hover) ?? ''}`}
        </span>
        <span className="gap" />
        {LEGEND.map((grade) => (
          <span key={grade} className="key" style={{ '--grade': GRADES[grade].ink }}>
            {grade}
          </span>
        ))}
      </div>
    </>
  );
}
