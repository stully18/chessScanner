import type { Position } from 'chessops/chess';
import type { NormalMove, Role, Square } from 'chessops/types';
import { opposite } from 'chessops/util';

import { capturers, exchange, VALUES } from './exchange.ts';
import { expected, type Pair, type Ply, type Score, toUci } from './review.ts';

export interface Offer {
  role: Role;
  square: Square;
}

/** A pawn doesn't count, and neither does a piece for a similar one. */
const SACRIFICE = 2;

/** Every legal move, with pawns promoting to a queen. */
function* legal(pos: Position): Generator<NormalMove> {
  for (const [from, dests] of pos.allDests()) {
    for (const to of dests) {
      const promotes = pos.board.getRole(from) === 'pawn' && (to < 8 || to > 55);
      yield { from, to, promotion: promotes ? 'queen' : undefined };
    }
  }
}

/** The most the opponent can win by taking one piece after `move`, less what the move itself took. */
function offer(pos: Position, move: NormalMove): (Offer & { cost: number }) | undefined {
  const color = pos.turn;
  const target = pos.board.get(move.to);
  const taken = target && target.color !== color ? VALUES[target.role] : 0;
  const next = pos.clone();
  next.play(move);
  let best: (Offer & { cost: number }) | undefined;
  for (const square of next.board[color].diff(next.board.pawn).diff(next.board.king)) {
    const cost = exchange(next, square) - taken;
    if (cost > (best?.cost ?? 0)) best = { role: next.board.getRole(square)!, square, cost };
  }
  return best;
}

/** The piece given up by the move from `before` to `after`, if the player had a choice. `played` scores the move. */
export function sacrifice(before: Ply, after: Ply, played: Score): Offer | undefined {
  const { pos } = before;
  const uci = after.moves.at(-1)!;
  const move = [...legal(pos)].find((m) => toUci(pos, m) === uci);
  if (!move || move.promotion) return;
  const given = offer(pos, move);
  if (!given || given.cost < SACRIFICE) return;
  // If the player can win as much straight back, it was a trade, unless the point is checkmate.
  const mates = played.mate !== null && played.mate > 0 === (pos.turn === 'white');
  const accepted = after.pos.clone();
  accepted.play({ from: capturers(accepted, given.square)[0], to: given.square });
  const targets = [...accepted.board[opposite(pos.turn)]];
  if (!mates && targets.some((square) => exchange(accepted, square) >= given.cost)) return;
  // When every move loses a piece, losing one isn't a sacrifice.
  for (const other of legal(pos)) {
    if ((offer(pos, other)?.cost ?? 0) < SACRIFICE) return { role: given.role, square: given.square };
  }
}

/** Whether a sacrifice is good enough, before knowing what else the player could have done. */
export function sound({ best, played }: Pair, before: Ply, slack = 0.02): boolean {
  const color = before.pos.turn;
  return expected(best, color) - expected(played, color) <= slack && expected(played, color) >= 0.5 - slack;
}

/** The other legal moves, so the engine can look for the best alternative. */
export function others(before: Ply, after: Ply): string[] {
  const played = after.moves.at(-1)!;
  return [...new Set([...legal(before.pos)].map((move) => toUci(before.pos, move)))].filter((uci) => uci !== played);
}

/**
 * Whether the sacrifice stands out from the best other move. It doesn't when the player was winning easily anyway,
 * by a piece or by mate, or when a quieter move was about as good.
 */
export function special(played: Score, other: Score, before: Ply): boolean {
  const sign = before.pos.turn === 'white' ? 1 : -1;
  if (other.mate !== null ? other.mate * sign > 0 : other.cp! * sign >= 300) return false;
  return played.mate !== null || other.mate !== null || (played.cp! - other.cp!) * sign >= 50;
}
