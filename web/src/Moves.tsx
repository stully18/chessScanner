import { memo, useEffect, useRef } from 'react';

import { type Grade, type Review, TURNS } from './review.ts';
import { Badge, GRADES } from './ui.tsx';

interface CellProps {
  n: number;
  san: string;
  title: string;
  grade?: Grade;
  verified: boolean;
  current: boolean;
  onSelect: (n: number) => void;
}

const Cell = memo(function Cell({ n, san, title, grade, verified, current, onSelect }: CellProps) {
  const turn = !!grade && TURNS.has(grade);
  const state = turn ? (verified ? ' · verified' : ' · provisional') : '';
  const description = `${title}${grade ? `  ${grade}` : ''}${state}`;
  return (
    <button
      data-ply={n}
      aria-current={current ? 'true' : undefined}
      aria-label={description}
      title={description}
      onClick={() => onSelect(n)}
    >
      <span>{san}</span>
      {grade && (
        <Badge tone={GRADES[grade]} provisional={turn && !verified}>
          {grade}
        </Badge>
      )}
    </button>
  );
});

export function Moves({ review, onSelect }: { review: Review; onSelect: (n: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const { cursor } = review;
  useEffect(() => {
    // Scroll the list itself. scrollIntoView could also move the page.
    const list = box.current!;
    const cell = list.querySelector<HTMLElement>(`[data-ply="${cursor}"]`);
    if (!cell) list.scrollTop = 0;
    else {
      const top = cell.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
      if (top < list.scrollTop) list.scrollTop = top;
      const bottom = top + cell.offsetHeight - list.clientHeight;
      if (bottom > list.scrollTop) list.scrollTop = bottom;
    }
  }, [cursor]);

  const rows = new Map<number, { white?: number; black?: number }>();
  review.positions.slice(0, -1).forEach(({ pos }, i) => {
    rows.set(pos.fullmoves, { ...rows.get(pos.fullmoves), [pos.turn]: i + 1 });
  });
  const cell = (n?: number) =>
    n && (
      <Cell
        n={n}
        san={review.san(n)}
        title={review.moves[n]}
        grade={review.labels.get(n)}
        verified={review.verified.has(n)}
        current={n === cursor}
        onSelect={onSelect}
      />
    );
  return (
    <div className="moves" ref={box}>
      <table aria-label="Move list, White and Black">
        <tbody>
          {[...rows].map(([number, { white, black }]) => (
            <tr key={number}>
              <th scope="row">{number}.</th>
              <td>{cell(white)}</td>
              <td>{cell(black)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
