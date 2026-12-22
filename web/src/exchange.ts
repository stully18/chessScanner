import type { Position } from 'chessops/chess';
import type { Role, Square } from 'chessops/types';
import { opposite } from 'chessops/util';

export const VALUES: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 };

/** The pieces that can legally capture on a square, least valuable first. */
export function capturers(pos: Position, square: Square): Square[] {
  if (pos.board.get(square)?.color !== opposite(pos.turn)) return [];
  const ctx = pos.ctx();
  return [...pos.kingAttackers(square, pos.turn, pos.board.occupied)]
    .filter((from) => pos.dests(from, ctx).has(square))
    .sort((a, b) => VALUES[pos.board.getRole(a)!] - VALUES[pos.board.getRole(b)!]);
}

/** What the side to move wins by capturing on a square, if both sides keep recapturing sensibly. */
export function exchange(pos: Position, square: Square): number {
  const [from] = capturers(pos, square);
  if (from === undefined) return 0;
  const value = VALUES[pos.board.getRole(square)!];
  const next = pos.clone();
  const promotes = pos.board.getRole(from) === 'pawn' && (square < 8 || square > 55);
  next.play({ from, to: square, promotion: promotes ? 'queen' : undefined });
  return Math.max(0, value - exchange(next, square));
}

/** The same position with the other player to move. */
export function pass(pos: Position): Position {
  const next = pos.clone();
  next.turn = opposite(pos.turn);
  next.epSquare = undefined;
  return next;
}
