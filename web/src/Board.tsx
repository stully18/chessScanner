import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { chessgroundDests } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import type { Color, Role } from 'chessops/types';
import { parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';

import { expected, type Grade, type Ply, type Score, terminal } from './review.ts';
import { GRADES, ICONS } from './ui.tsx';

export interface Arrow {
  uci: string;
  kind: 'best' | 'played';
}

interface Props {
  ply: Ply;
  bottom: Color;
  arrows: Arrow[];
  /** Colors the last move and puts an icon on the piece. A provisional grade gets a faded icon. */
  grade?: { label: Grade; provisional: boolean };
  /** A square to highlight without saying where its piece goes. */
  hint?: Key;
  /** Fills the evaluation bar. Null while it is unknown. Without it there is no bar. */
  score?: Score | null;
  animate: boolean;
  disabled?: boolean;
  /** Returning false rejects the move, and the piece goes back. */
  onMove: (uci: string) => boolean | void;
}

const PROMOTIONS: [Role, string][] = [
  ['queen', 'q'],
  ['knight', 'n'],
  ['rook', 'r'],
  ['bishop', 'b'],
];
const squares = (uci: string) => [uci.slice(0, 2), uci.slice(2, 4)] as [Key, Key];
const brush = (color: string) => ({ key: color.slice(1), color, opacity: 1, lineWidth: 11 });
const shape = ({ uci, kind }: Arrow): DrawShape => {
  const [orig, dest] = squares(uci);
  return { orig, dest, brush: kind === 'best' ? 'green' : 'red' };
};

const icon = (square: Key, { label, provisional }: NonNullable<Props['grade']>): DrawShape => ({
  orig: square,
  customSvg: {
    html: `<g class="grade-icon" opacity="${provisional ? 0.65 : 1}"><circle cx="82" cy="18" r="19" fill="${GRADES[label]}" stroke="#09100d" stroke-width="3"/>${ICONS[label]}</g>`,
  },
});

export function Board({ ply, bottom, arrows, grade, hint, score, animate, disabled, onMove }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const board = useRef<Api | null>(null);
  const [promotion, setPromotion] = useState<string | null>(null);

  function played(from: string, to: string) {
    const piece = ply.pos.board.get(parseSquare(from)!);
    if (piece?.role === 'pawn' && /[18]$/.test(to)) setPromotion(from + to);
    else move(from + to);
  }
  function move(uci: string) {
    if (onMove(uci) !== false) return;
    setPromotion(null);
    sync();
  }
  const handler = useRef(played);
  handler.current = played;

  function sync() {
    const { turn } = ply.pos;
    const last = ply.moves.at(-1);
    board.current!.set({
      fen: makeFen(ply.pos.toSetup()),
      orientation: bottom,
      turnColor: turn,
      check: ply.pos.isCheck(),
      lastMove: last ? squares(last) : [],
      animation: { enabled: animate },
      movable: {
        color: turn,
        dests: disabled || terminal(ply) ? new Map() : (chessgroundDests(ply.pos) as Map<Key, Key[]>),
      },
    });
  }

  useEffect(() => {
    const api = Chessground(box.current!, {
      animation: { duration: 125 },
      movable: { free: false, events: { after: (from, to) => handler.current(from, to) } },
      premovable: { enabled: false },
      drawable: {
        enabled: false,
        brushes: {
          green: brush('#14B8A6'),
          red: { ...brush('#F87171'), lineWidth: 8 },
          blue: brush('#14B8A6'),
          yellow: brush('#FBBF24'),
        },
      },
    });
    board.current = api;
    return () => api.destroy();
  }, []);

  useEffect(() => {
    setPromotion(null);
    board.current!.cancelMove();
    sync();
  }, [ply, bottom, disabled]);

  const drawn = arrows.map(({ uci, kind }) => uci + kind).join();
  useEffect(() => {
    const last = ply.moves.at(-1);
    const shapes = arrows.map(shape);
    if (grade && last) shapes.push(icon(squares(last)[1], grade));
    const from = arrows.filter(({ kind }) => kind === 'best').map(({ uci }) => squares(uci)[0]);
    if (hint) from.push(hint);
    const custom = new Map(from.map((square) => [square, 'best-from']));
    board.current!.set({ highlight: { custom }, drawable: { autoShapes: shapes } });
  }, [drawn, grade?.label, grade?.provisional, hint, ply, bottom]);

  return (
    <div className="board-area">
      <div className={score === undefined ? 'board' : 'board scored'}>
        {score !== undefined && <Evaluation score={score} bottom={bottom} />}
        <div className="squares" style={{ '--grade': grade && GRADES[grade.label] }}>
          <div ref={box} />
          {promotion && (
            <div className="promotion cg-wrap" role="dialog" aria-label="Promote to">
              {PROMOTIONS.map(([role, letter], i) => (
                <button key={role} autoFocus={!i} aria-label={role} onClick={() => move(promotion + letter)}>
                  <piece className={`${ply.pos.turn} ${role}`} />
                </button>
              ))}
              <button
                className="cancel"
                onClick={() => {
                  setPromotion(null);
                  sync();
                }}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** The score in the few characters that fit on the bar. */
function brief({ cp, mate, result }: Score): string {
  if (result) return result === '1/2-1/2' ? '½' : result;
  if (mate !== null) return `M${Math.abs(mate)}`;
  const pawns = Math.abs(cp!) / 100;
  return (cp! < 0 ? '−' : '+') + (pawns < 9.95 ? pawns.toFixed(1) : Math.round(pawns));
}

function Evaluation({ score, bottom }: { score: Score | null; bottom: Color }) {
  const white = score ? expected(score, 'white') : 0.5;
  // The number sits at the end of the side that is ahead, where the bar is widest behind it.
  const ahead = white >= 0.5 ? 'white' : 'black';
  return (
    <div className="eval" role="img" aria-label={`White's expected score ${Math.round(white * 100)}%`}>
      <div style={{ height: `${white * 100}%`, [bottom === 'white' ? 'bottom' : 'top']: 0 }} />
      {score && <span className={ahead} style={{ [bottom === ahead ? 'bottom' : 'top']: 4 }}>{brief(score)}</span>}
    </div>
  );
}

declare module 'react' {
  interface CSSProperties {
    '--grade'?: string;
  }
  namespace JSX {
    interface IntrinsicElements {
      piece: { className: string };
    }
  }
}
