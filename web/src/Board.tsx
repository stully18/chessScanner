import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { chessgroundDests } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import type { Color, Role } from 'chessops/types';
import { parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';

import { type Ply, terminal } from './review.ts';

export interface Arrow {
  uci: string;
  kind: 'best' | 'played';
}

interface Props {
  ply: Ply;
  bottom: Color;
  arrows: Arrow[];
  /** White's expected score, from 0 to 1. Without it there is no evaluation bar. */
  white?: number;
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

export function Board({ ply, bottom, arrows, white, animate, disabled, onMove }: Props) {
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
          red: brush('#F87171'),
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
  useEffect(() => board.current!.setAutoShapes(arrows.map(shape)), [drawn, ply, bottom]);

  return (
    <div className="board-area">
      <div className="board">
        {white !== undefined && (
          <div className="eval" role="img" aria-label={`White's expected score ${Math.round(white * 100)}%`}>
            <div style={{ height: `${white * 100}%`, [bottom === 'white' ? 'bottom' : 'top']: 0 }} />
          </div>
        )}
        <div className="squares">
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

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      piece: { className: string };
    }
  }
}
