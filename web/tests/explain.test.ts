import { expect, it } from 'vitest';

import { explain } from '../src/explain.ts';
import { classify, follow, parse, Review, type Score } from '../src/review.ts';

const cp = (value: number, pv: string): Score => ({
  cp: value,
  mate: null,
  wdl: [500 + value / 2, 0, 500 - value / 2],
  depth: 12,
  pv: pv.split(' ').filter(Boolean),
});
const mate = (moves: number, pv: string): Score => ({
  ...cp(moves > 0 ? 1000 : -1000, pv),
  cp: null,
  mate: moves,
});

/** Explains the last move of a game. Scores are White's, and `played` holds the line after the move. */
function last(pgn: string, best: Score, played: Score, side: 'white' | 'black' = 'white') {
  const { positions } = new Review(parse(pgn)[0], side);
  const [before, after] = positions.slice(-2);
  // Lines with a typo would be cut short and quietly test nothing.
  expect(follow(before, best.pv).moves).toHaveLength(best.pv.length);
  expect(follow(after, played.pv).moves).toHaveLength(played.pv.length);
  const label = classify(best, played, after.moves.at(-1)!, before.pos.turn);
  return explain(before, after, { best, played }, played.pv, label, side);
}
const fen = (position: string, moves: string) => `[FEN "${position}"]\n\n${moves} *`;

it('says when a moved piece can be taken', () => {
  const { text, demos } = last(
    '1. e4 e5 2. Nf3 Nc6 3. Nxe5 *',
    cp(30, 'f1b5 a7a6 b5a4 g8f6'),
    cp(-250, 'c6e5 d2d4 e5g6 f1c4'),
  );
  expect(text).toEqual(['Your knight on e5 can be taken.', 'After 3... Nxe5, you lose a knight for a pawn.']);
  expect(demos).toEqual([
    { label: 'Show why', from: 'after', line: ['c6e5'] },
    { label: 'Show better line', from: 'before', line: ['f1b5', 'a7a6', 'b5a4', 'g8f6'] },
  ]);
});

it('says when a move leaves a piece undefended, from either side of the board', () => {
  const game = fen('4k3/8/8/8/3n4/8/1K1R4/4R3 b - - 0 1', '1... Kd8');
  const best = cp(300, 'd4e6 d2e2 e8f7 e2e5');
  const lost = cp(700, 'd2d4 d8c7 e1e7 c7c6');
  expect(last(game, best, lost, 'black').text).toEqual([
    'Your knight on d4 was already under attack.',
    'After 2. Rxd4+, you lose a knight.',
  ]);
  expect(last(game, best, lost).text[1]).toBe('After 2. Rxd4+, your opponent loses a knight.');
  expect(
    last(
      fen('4k3/p7/8/8/3N4/2K5/P2r4/8 w - - 0 1', '1. Kb3'),
      cp(-150, 'c3d2 e8e7 d2d3 e7d6'),
      cp(-600, 'd2d4 b3c3 d4d8 c3c4'),
    ).text,
  ).toEqual([
    'This leaves your knight on d4 undefended.',
    'After 1... Rxd4, you lose a knight.',
    'Kxd2 would have won a rook.',
  ]);
});

it('explains allowed, missed and delivered mates', () => {
  const allowed = last('1. f3 e5 2. g4 *', cp(-60, 'e2e4 b8c6'), mate(-1, 'd8h4'));
  expect(allowed.text).toEqual(['This allows Qh4, which is checkmate.']);
  const missed = last('1. f3 e5 2. g4 a6 *', mate(-1, 'd8h4'), cp(-50, 'e2e4 b8c6 b1c3 g8f6'));
  expect(missed.text[0]).toBe('Your opponent had checkmate with Qh4#.');
  const done = last('1. f3 e5 2. g4 Qh4# *', mate(-1, 'd8h4'), {
    ...mate(-1, ''),
    mate: 0,
    result: '0-1',
  });
  expect(done.demos).toEqual([]);
});

it('says when a win becomes stalemate', () => {
  const { text } = last(
    fen('k7/8/1K6/8/8/8/8/2Q5 w - - 0 1', '1. Qc7'),
    mate(1, 'c1c8'),
    { ...cp(0, ''), result: '1/2-1/2' },
  );
  expect(text).toEqual(['This is stalemate, so the game is a draw.', 'You had checkmate with Qc8#.']);
});

it('stays quiet about material when it is not the reason', () => {
  const even = last(
    '1. e4 d5 2. a3 *',
    cp(40, 'e4d5 d8d5 b1c3 d5a5'),
    cp(-150, 'd5e4 b1c3 g8f6 c3e4 b8c6 g1f3'),
  );
  expect(even.text).toEqual(['Stockfish expects 2... dxe4 3. Nc3 Nf6 4. Nxe4.']);
  // Losing one pawn doesn't explain a swing of nine.
  const pawn = last(
    '1. e4 e5 2. Nf3 Nc6 3. a3 d6 4. b3 *',
    cp(400, 'f1b5 a7a6'),
    cp(-500, 'c8g4 h2h3 g4f3 d1f3 c6d4 f3d1 d4c2 d1c2'),
  );
  expect(pawn.text[0]).toMatch(/^Stockfish expects/);
});

it('does not trust a line that stops in the middle of an exchange', () => {
  const { text } = last('1. e4 e5 2. Nf3 Nc6 3. Bb5 h6 *', cp(20, 'g8f6 e1g1'), cp(300, 'b5c6'), 'black');
  expect(text).toEqual(['Stockfish expects 4. Bxc6.']);
});

it('copes with missing lines', () => {
  const { positions } = new Review(parse('1. e4 e5 *')[0], 'white');
  const pair = { best: cp(0, ''), played: cp(200, '') };
  expect(explain(positions[1], positions[2], pair, [], 'Mistake', 'white')).toEqual({ text: [], demos: [] });
});
