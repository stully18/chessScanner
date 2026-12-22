import { attacks, between } from 'chessops/attacks';
import type { Position } from 'chessops/chess';
import { makeSanVariation } from 'chessops/san';
import type { Color, NormalMove, Role, Square } from 'chessops/types';
import { makeSquare, opposite } from 'chessops/util';

import { follow, type Grade, type Pair, type Ply, sanLine } from './review.ts';

/** A line that can be played on the board. */
export interface Demo {
  label: string;
  /** Whether the line starts before the reviewed move or after it. */
  from: 'before' | 'after';
  line: string[];
}

export interface Explanation {
  text: string[];
  demos: Demo[];
}

interface Step {
  move: NormalMove;
  before: Position;
  after: Position;
  taken?: Role;
}

/** Material won by one player in an engine line. */
interface Gain {
  /** How many steps it takes, counting the first one. */
  length: number;
  amount: number;
  /** What the winner gets and gives, without the equal trades. Empty when a pawn promotes. */
  won: Role[];
  lost: Role[];
  promotes: boolean;
}

const VALUES: Record<Role, number> = { pawn: 1, knight: 3, bishop: 3, rook: 5, queen: 9, king: 100 };
/** Engine lines are less reliable the longer they get. */
const LINE = 12;
/** A gain that takes longer than this isn't what the move is about. */
const SOON = 7;

function steps(from: Ply, line: string[]): Step[] {
  let { pos } = from;
  return follow(from, line.slice(0, LINE)).moves.map((move) => {
    const before = pos;
    const { from: orig, to } = move as NormalMove;
    const passant = before.board.getRole(orig) === 'pawn' && to === before.epSquare;
    const target = before.board.get(to);
    pos = before.clone();
    pos.play(move);
    const taken = passant ? 'pawn' : target && target.color !== before.turn ? target.role : undefined;
    return { move: move as NormalMove, before, after: pos, taken };
  });
}

/** The pieces that can legally capture on a square, least valuable first. */
function capturers(pos: Position, square: Square): Square[] {
  if (pos.board.get(square)?.color !== opposite(pos.turn)) return [];
  const ctx = pos.ctx();
  return [...pos.kingAttackers(square, pos.turn, pos.board.occupied)]
    .filter((from) => pos.dests(from, ctx).has(square))
    .sort((a, b) => VALUES[pos.board.getRole(a)!] - VALUES[pos.board.getRole(b)!]);
}

/** What the side to move wins by capturing on a square, if both sides keep recapturing sensibly. */
function exchange(pos: Position, square: Square): number {
  const [from] = capturers(pos, square);
  if (from === undefined) return 0;
  const value = VALUES[pos.board.getRole(square)!];
  const next = pos.clone();
  const promotes = pos.board.getRole(from) === 'pawn' && (square < 8 || square > 55);
  next.play({ from, to: square, promotion: promotes ? 'queen' : undefined });
  return Math.max(0, value - exchange(next, square));
}

/** The same position with the other player to move. */
function pass(pos: Position): Position {
  const next = pos.clone();
  next.turn = opposite(pos.turn);
  next.epSquare = undefined;
  return next;
}

function balance({ board }: Position, color: Color): number {
  let sum = 0;
  for (const [, { role, color: owner }] of board) if (role !== 'king') sum += VALUES[role] * (owner === color ? 1 : -1);
  return sum;
}

/** The points in a line where no exchange is under way, with what `color` has won by then. */
function settled(line: Step[], color: Color): { length: number; net: number }[] {
  if (!line.length) return [];
  const start = balance(line[0].before, color);
  const loud = ({ taken, move }: Step) => !!taken || !!move.promotion;
  return line
    .map(({ after }, i) => ({ after, length: i + 1, net: balance(after, color) - start }))
    .filter(({ after, length }) => {
      if (line.slice(length, length + 2).some(loud)) return false;
      if (length + 2 <= line.length || after.isCheckmate()) return true;
      const { after: end } = line[line.length - 1];
      return !end.isCheck() && [...end.board[opposite(end.turn)]].every((square) => !exchange(end, square));
    });
}

/** Removes what both players lost, so an even trade isn't reported. */
function uneven(won: Role[], lost: Role[]): [Role[], Role[]] {
  const left = [...lost];
  const cancel = (same: (a: Role, b: Role) => boolean) => (role: Role) => {
    const i = left.findIndex((other) => same(role, other));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  };
  const kept = won.filter(cancel((a, b) => a === b)).filter(cancel((a, b) => VALUES[a] === VALUES[b]));
  return [kept, left];
}

/** Material that `color` wins soon and doesn't give back later in the line. */
function gain(line: Step[], color: Color): Gain | undefined {
  const points = settled(line, color);
  const point = points.find(
    ({ length, net }, i) => length <= SOON && net >= 1 && points.slice(i).every((later) => later.net >= net),
  );
  if (!point) return;
  const played = line.slice(0, point.length);
  const length = played.findLastIndex(({ taken, move }) => taken || move.promotion) + 1;
  const taken = (by: Color) => played.flatMap((step) => (step.taken && step.before.turn === by ? step.taken : []));
  const promotions = played.filter(({ move }) => move.promotion);
  if (promotions.length) {
    const [{ before, move }] = promotions;
    const { board } = played[point.length - 1].after;
    const stands = before.turn === color && board.get(move.to)?.color === color;
    if (promotions.length > 1 || !stands) return;
    return { length, amount: point.net, won: [], lost: [], promotes: true };
  }
  const [won, lost] = uneven(taken(color), taken(opposite(color)));
  return { length, amount: point.net, won, lost, promotes: false };
}

/** A pattern that explains how a move wins material. Pieces are described from the winner's side. */
interface Tactic {
  kind: 'fork' | 'pin' | 'skewer' | 'discovery' | 'trap';
  /** The step of the line that does it. */
  at: number;
  /** The enemy pieces it is aimed at. */
  targets: Square[];
  /** The piece that a discovered attack comes from. */
  source?: Square;
}

/** The first enemy piece a rook, bishop or queen attacks in each direction, and the piece behind it. */
function through({ board }: Position, square: Square): [Square, Square][] {
  const piece = board.get(square)!;
  if (!['bishop', 'rook', 'queen'].includes(piece.role)) return [];
  const enemies = board[opposite(piece.color)];
  return [...attacks(piece, square, board.occupied).intersect(enemies)].flatMap((front) => {
    const beyond = attacks(piece, square, board.occupied.without(front)).intersect(enemies);
    return [...beyond].filter((back) => between(square, back).has(front)).map((back): [Square, Square] => [front, back]);
  });
}

/** Whether every legal move of an attacked piece loses it, or more than it takes. */
function trapped(pos: Position, square: Square): boolean {
  const value = VALUES[pos.board.getRole(square)!];
  return [...pos.dests(square)].every((to) => {
    const taken = pos.board.getRole(to);
    const next = pos.clone();
    next.play({ from: square, to });
    return exchange(next, to) - (taken ? VALUES[taken] : 0) >= Math.min(value, 3) - 1;
  });
}

/** The first pattern behind the winner's moves from step `at` on. It can follow a sacrifice. */
function tactic(line: Step[], at: number, won: Gain): Tactic | undefined {
  for (; at < won.length; at += 2) {
    const found = pattern(line, at, won);
    if (found) return { ...found, at };
  }
}

/**
 * The pattern behind the step at `at`, if the line goes on to win one of the pieces it is aimed at.
 * Without that proof, a fork or a pin is only something that happens to be on the board.
 */
function pattern(line: Step[], at: number, { length }: Gain): Omit<Tactic, 'at'> | undefined {
  const step = line[at];
  const { before, after, move } = step;
  const color = before.turn;
  const piece = after.board.get(move.to)!;
  const { board } = after;
  const value = (square: Square) => VALUES[board.getRole(square)!];
  const wins = line.slice(at + 1, length).filter(({ before: { turn }, taken }) => turn === color && taken);
  /** Whether the line has the piece on `by` take what stands on `target` now. */
  const falls = (target: Square, by?: Square) =>
    wins.some(
      (win) =>
        win.move.to === target && win.taken === board.getRole(target) && (by === undefined || win.move.from === by),
    );
  /** The same, for a piece that may run or take something first. */
  const hunted = (target: Square) => {
    let now = target;
    return line.slice(at + 1, length).some(({ move: { from, to }, before: { turn } }) => {
      if (turn === color) return to === now;
      if (from === now) now = to;
      return false;
    });
  };
  // A piece that is simply taken needs no pattern.
  if (!wins.length) return;
  const enemies = board[opposite(color)];
  const loose = (target: Square) => after.kingAttackers(target, opposite(color), board.occupied).isEmpty();

  const reach = attacks(piece, move.to, board.occupied).intersect(enemies);
  const forked = [...reach].filter(
    (target) => value(target) > VALUES[piece.role] || (loose(target) && board.getRole(target) !== 'pawn'),
  );
  if (forked.length > 1 && forked.some((target) => falls(target, move.to))) {
    return { kind: 'fork', targets: forked.sort((a, b) => value(b) - value(a)) };
  }
  for (const [front, back] of through(after, move.to)) {
    if (value(front) > value(back) && value(front) >= 5 && board.getRole(back) !== 'pawn' && falls(back, move.to)) {
      return { kind: 'skewer', targets: [front, back] };
    }
    if (value(back) > value(front) && board.getRole(front) !== 'pawn' && value(back) >= 9 && falls(front)) {
      return { kind: 'pin', targets: [front, back] };
    }
  }
  for (const source of board[color]) {
    if (source === move.to || !['bishop', 'rook', 'queen'].includes(board.getRole(source)!)) continue;
    const seen = attacks(board.get(source)!, source, board.occupied).intersect(enemies);
    const old = attacks(board.get(source)!, source, before.board.occupied);
    for (const target of seen.diff(old)) {
      if (!between(source, target).has(move.from)) continue;
      const check = board.getRole(target) === 'king' && wins.some((win) => win.move.from === move.to);
      if (check || falls(target, source)) return { kind: 'discovery', targets: [target], source };
    }
  }
  for (const target of reach) {
    const role = board.getRole(target);
    if (role !== 'pawn' && role !== 'king' && !after.isCheck() && hunted(target) && exchange(pass(after), target) > 1) {
      if (trapped(after, target)) return { kind: 'trap', targets: [target] };
    }
  }
}

const NUMBERS = ['', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
function pieces(roles: Role[]): string {
  const names = (['queen', 'rook', 'bishop', 'knight', 'pawn'] as const).flatMap((role) => {
    const count = roles.filter((r) => r === role).length;
    return count ? `${NUMBERS[count]} ${role}${count > 1 ? 's' : ''}` : [];
  });
  return list(names);
}
const list = (names: string[]) =>
  names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
const trade = (get: Role[], give: Role[]) => pieces(get) + (give.length ? ` for ${pieces(give)}` : '');

const san = (from: Ply, uci: string) => sanLine(from, [uci]).replace(/^\d+\.+ /, '');

/** Says what a tactic does. `whose` owns the pieces it is aimed at. */
function describe(line: Step[], { kind, at: step, targets, source }: Tactic, whose: string, start: string): string {
  const { before, move, after } = line[step];
  const { board } = after;
  const name = start || makeSanVariation(before, [move]).replace(/^\d+\.+ /, '');
  const at = (square: Square) => {
    const role = board.getRole(square)!;
    return role === 'king' ? role : `${role} on ${makeSquare(square)}`;
  };
  const [first, second] = targets.map((square) => `${whose} ${at(square)}`);
  if (kind === 'fork') return `${name} forks ${list(targets.map((square) => `${whose} ${at(square)}`))}.`;
  if (kind === 'pin') return `${name} pins ${first} to ${second}.`;
  if (kind === 'skewer') return `${name} attacks ${first}, with ${second} behind it.`;
  if (kind === 'trap') return `${name} traps ${first}.`;
  const from = `the ${at(source!)}`;
  if (board.getRole(targets[0]) === 'king') return `${name} uncovers a check from ${from}.`;
  return `${name} uncovers an attack on ${first} from ${from}.`;
}

/** Explains the move from `before` to `after`. `side` is the player reading the review. */
export function explain(
  before: Ply,
  after: Ply,
  { best, played }: Pair,
  /** Stockfish's line after the move. */
  replies: string[],
  label: Grade,
  side: Color,
): Explanation {
  const color = before.pos.turn;
  const sign = color === 'white' ? 1 : -1;
  const mine = color === side;
  const you = mine ? 'you' : 'your opponent';
  const You = mine ? 'You' : 'Your opponent';
  const Your = mine ? 'Your' : 'Their';
  const They = mine ? 'Your opponent' : 'You';
  const text: string[] = [];
  const demos: Demo[] = [];
  if (label === 'Best' || label === 'Good' || label === 'Found mate') return { text, demos };

  const why = (line: string[]) => demos.push({ label: 'Show why', from: 'after', line });
  const instead = (line: string[]) => demos.push({ label: 'Show better line', from: 'before', line });
  const actual = steps(before, [after.moves.at(-1)!, ...replies]);
  const better = steps(before, best.pv);
  // Both lines are judged where they come to rest. Without that point, material proves nothing.
  const end = settled(actual, color).at(-1)?.net;
  const could = settled(better, color).at(-1)?.net;
  const swing = best.cp === null || played.cp === null ? 0 : (best.cp - played.cp) * sign;
  /** Whether the material is a big enough part of what the move cost. */
  const matters = ({ amount }: Gain) => swing <= amount * 250 + 100;

  const loss = gain(actual, opposite(color));
  if (after.pos.isStalemate()) {
    text.push('This is stalemate, so the game is a draw.');
  } else if (played.mate !== null && played.mate * sign < 0) {
    const moves = Math.abs(played.mate);
    const first = replies[0] && san(after, replies[0]);
    if (moves === 1 && first) text.push(`This allows ${first.replace(/[+#]$/, '')}, which is checkmate.`);
    else text.push(`${They} can now force mate in ${moves}${first ? `, starting with ${first}` : ''}.`);
    if (replies.length) why(replies.slice(0, moves * 2 - 1));
  } else if (loss && loss.length > 1 && could !== undefined && could > -loss.amount && matters(loss)) {
    const line = replies.slice(0, loss.length - 1);
    const result = loss.promotes
      ? `${mine ? 'your opponent promotes' : 'you promote'} a pawn`
      : `${you} lose${mine ? '' : 's'} ${trade(loss.won, loss.lost)}`;
    const found = tactic(actual, 1, loss);
    const cause = exposed(actual, loss);
    if (found) text.push(describe(actual, found, mine ? 'your' : 'their', ''));
    else if (cause) text.push(cause.replace('Your', Your).replace('your', Your.toLowerCase()));
    text.push(
      line.length <= 4
        ? `After ${sanLine(after, line)}, ${result}.`
        : `After ${sanLine(after, line.slice(0, 1))} and best play, ${result}.`,
    );
    why(line);
  }

  const first = best.pv[0];
  if (first && first !== after.moves.at(-1)) {
    const name = san(before, first);
    const win = gain(better, color);
    if (best.mate !== null && best.mate * sign > 0) {
      const moves = Math.abs(best.mate);
      if (moves === 1) text.push(`${You} had checkmate with ${name}.`);
      else text.push(`${You} had mate in ${moves}, starting with ${name}.`);
      instead(best.pv.slice(0, moves * 2 - 1));
    } else if (win && end !== undefined && win.amount > end && matters(win)) {
      // Only a capture or a pawn move resets this count, so the piece being taken has just captured.
      const captured = !before.pos.halfmoves && better[0].taken && better[0].taken !== 'pawn';
      const back = captured && before.moves.at(-1)?.slice(2, 4) === makeSquare(better[0].move.to);
      const rest = best.pv.slice(1, win.length);
      const how = rest.length && rest.length <= 4 ? `: ${sanLine(follow(before, [first]).ply, rest)}` : '';
      if (win.promotes) text.push(`${name} would have promoted a pawn${how}.`);
      else text.push(`${name} would have won ${back ? 'back ' : ''}${trade(win.won, win.lost)}${how}.`);
      const found = tactic(better, 0, win);
      if (found) text.push(describe(better, found, mine ? 'their' : 'your', found.at ? '' : 'It'));
      instead(best.pv.slice(0, win.length));
    }
  }

  if (!text.length && replies.length) {
    text.push(`Stockfish expects ${sanLine(after, replies.slice(0, 4))}.`);
    why(replies.slice(0, 4));
  }
  if (first && !demos.some(({ from }) => from === 'before')) instead(best.pv.slice(0, 5));
  return { text, demos };

  /** Why the first piece lost could be taken at once. */
  function exposed([move, reply]: Step[], { won }: Gain): string | undefined {
    if (!reply?.taken || !won.includes(reply.taken)) return;
    const { to } = reply.move;
    const piece = `${reply.taken} on ${makeSquare(to)}`;
    if (reply.before.board.get(to)?.color !== color) return;
    if (to === move.move.to) return `Your ${piece} can be taken.`;
    const guards = (pos: Position) => pos.kingAttackers(to, color, pos.board.occupied);
    if (guards(move.after).isEmpty() && guards(move.before).nonEmpty()) return `This leaves your ${piece} undefended.`;
    if (capturers(pass(move.before), to).length) return `Your ${piece} was already under attack.`;
    return `This opens the way to your ${piece}.`;
  }
}
