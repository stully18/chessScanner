import { Chessground } from '@lichess-org/chessground';
import type { Api } from '@lichess-org/chessground/api';
import type { DrawShape } from '@lichess-org/chessground/draw';
import type { Key } from '@lichess-org/chessground/types';
import { chessgroundDests } from 'chessops/compat';
import { makeFen } from 'chessops/fen';
import type { Color, Role } from 'chessops/types';
import { parseSquare } from 'chessops/util';
import { useEffect, useRef, useState } from 'react';

import { display, expected, fromUci, type Grade, type Ply, type Score, terminal, toUci } from './review.ts';
import { GRADES, ICONS, still, usePhone } from './ui.tsx';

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
  /** How long a slide to a new position takes. */
  slideMs?: number;
  disabled?: boolean;
  /** Returning false rejects the move: it is marked as wrong, and then the piece goes back. */
  onMove: (uci: string) => boolean | void;
}

/** How long a rejected move stays on the board, and how long its piece takes to go back. */
const MISS_MS = 650;
const RETURN_MS = 250;
/** How long any other move takes to slide, unless `slideMs` says otherwise. */
const SLIDE_MS = 125;

const PROMOTIONS: [Role, string][] = [
  ['queen', 'q'],
  ['knight', 'n'],
  ['rook', 'r'],
  ['bishop', 'b'],
];
const squares = (uci: string) => [uci.slice(0, 2), uci.slice(2, 4)] as [Key, Key];
/** An arrow style. Its color is the CSS variable of the same name. */
const brush = (key: string) => ({ key, color: `var(--${key})`, opacity: 1, lineWidth: 11 });
const shape = ({ uci, kind }: Arrow): DrawShape => {
  const [orig, dest] = squares(uci);
  return { orig, dest, brush: kind === 'best' ? 'green' : 'red' };
};

/** A round icon on the corner of a square. */
const badge = (square: Key, name: string, color: string, content: string, opacity = 1): DrawShape => ({
  orig: square,
  customSvg: {
    html: `<g class="${name}" opacity="${opacity}"><circle cx="82" cy="18" r="19" fill="${color}" stroke="var(--mark-light)" stroke-width="3"/>${content}</g>`,
  },
});
const icon = (square: Key, { label, provisional }: NonNullable<Props['grade']>) =>
  badge(square, 'grade-icon', GRADES[label].mark, ICONS[label], provisional ? 0.65 : 1);
const cross = (square: Key) =>
  badge(square, 'miss-icon', 'var(--arrow-played)', '<path d="M75 11l14 14M89 11L75 25" stroke="var(--mark-light)" stroke-width="5" stroke-linecap="round"/>');

/** The last move's squares take on its grade, light enough for a piece to stand out on them. */
const tint = (grade: Grade) =>
  `color-mix(in srgb, color-mix(in srgb, ${GRADES[grade].mark} 60%, var(--mark-light)) 85%, transparent)`;

export function Board({ ply, bottom, arrows, grade, hint, score, animate, slideMs = SLIDE_MS, disabled, onMove }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const board = useRef<Api | null>(null);
  const [promotion, setPromotion] = useState<string | null>(null);
  /** Where a rejected move ended, while it is still on the board. */
  const [missed, setMissed] = useState<Key | null>(null);
  const returning = useRef(0);
  const fresh = useRef(true);

  function played(from: string, to: string) {
    const piece = ply.pos.board.get(parseSquare(from)!);
    if (piece?.role === 'pawn' && /[18]$/.test(to)) setPromotion(from + to);
    else move(from + to);
  }
  function move(uci: string) {
    if (onMove(uci) !== false) return;
    setPromotion(null);
    // Chessground lets nothing else move until the next sync, because it is the other side's turn.
    const to = squares(toUci(ply.pos, fromUci(ply.pos, uci)!))[1];
    setMissed(to);
    if (!still()) shake(to);
    returning.current = window.setTimeout(() => {
      setMissed(null);
      sync(!still(), RETURN_MS);
    }, MISS_MS);
  }
  function shake(square: Key) {
    // The dropped piece may not be drawn on its new square yet.
    board.current!.state.dom.redrawNow();
    const pieces = box.current!.querySelectorAll<HTMLElement & { cgKey?: Key }>('cg-board piece:not(.fading)');
    const piece = [...pieces].find(({ cgKey }) => cgKey === square);
    // Chessground positions pieces with `transform`, which `translate` adds to.
    const translate = [0, -6, 6, -4, 4, 0].map((share) => `${share}%`);
    piece?.animate({ translate }, { duration: 320, delay: 100, easing: 'ease-in-out' });
  }
  const handler = useRef(played);
  handler.current = played;

  function sync(slide = animate, duration = slideMs) {
    const { turn } = ply.pos;
    const last = ply.moves.at(-1);
    const fen = makeFen(ply.pos.toSetup());
    const { state, getFen } = board.current!;
    if (state.animation.current && fen.split(' ')[0] !== getFen()) {
      // Finish a running slide first. Chessground can keep a second copy of a piece that is still fading out.
      state.animation.current = undefined;
      state.dom.redrawNow();
    }
    board.current!.set({
      fen,
      orientation: bottom,
      turnColor: turn,
      check: ply.pos.isCheck(),
      lastMove: last ? squares(last) : [],
      // The first position appears at once instead of sliding in from the starting position.
      animation: { enabled: slide && !fresh.current, duration },
      movable: {
        color: turn,
        dests: disabled || terminal(ply) ? new Map() : (chessgroundDests(ply.pos) as Map<Key, Key[]>),
      },
    });
    fresh.current = false;
    // A slide that has started keeps its own speed. This is for the player's next move.
    board.current!.set({ animation: { enabled: animate, duration: SLIDE_MS } });
  }

  useEffect(() => {
    const api = Chessground(box.current!, {
      movable: { free: false, events: { after: (from, to) => handler.current(from, to) } },
      premovable: { enabled: false },
      drawable: {
        enabled: false,
        brushes: {
          green: brush('arrow-best'),
          red: { ...brush('arrow-played'), lineWidth: 8 },
          blue: brush('arrow-best'),
          yellow: brush('board-selected'),
        },
      },
    });
    board.current = api;
    return () => {
      clearTimeout(returning.current);
      api.destroy();
    };
  }, []);

  useEffect(() => {
    clearTimeout(returning.current);
    setMissed(null);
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
    if (missed) {
      shapes.push(cross(missed));
      custom.set(missed, 'missed');
    }
    board.current!.set({ highlight: { custom }, drawable: { autoShapes: shapes } });
  }, [drawn, grade?.label, grade?.provisional, hint, missed, ply, bottom]);

  return (
    <div className="board-area">
      <div className={score === undefined ? 'board' : 'board scored'}>
        {score !== undefined && <Evaluation score={score} bottom={bottom} />}
        <div className="squares" style={{ '--grade': grade && tint(grade.label) }}>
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
  const phone = usePhone();
  const white = score ? expected(score, 'white') : 0.5;
  // The number sits at the end of the side that is ahead, where the bar is widest behind it.
  const ahead = white >= 0.5 ? 'white' : 'black';
  return (
    <div
      className={`eval ${bottom}-below ${ahead}-ahead`}
      style={{ '--share': `${white * 100}%` }}
      role="img"
      aria-label={`White's expected score ${Math.round(white * 100)}%`}
    >
      <div />
      {/* Phones have the bar on its side, with room for the whole score beside it. */}
      {score && <span>{phone && score.cp !== null ? display(score) : brief(score)}</span>}
    </div>
  );
}

declare module 'react' {
  interface CSSProperties {
    '--grade'?: string;
    '--share'?: string;
  }
  namespace JSX {
    interface IntrinsicElements {
      piece: { className: string };
    }
  }
}
