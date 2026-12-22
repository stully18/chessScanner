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
  expect(text).toEqual([
    'Your knight on e5 can be taken.',
    'After 3... Nxe5, you lose a knight for a pawn.',
    'Bb5 develops the bishop.',
  ]);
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
  expect(allowed.text).toEqual(['This allows Qh4, which is checkmate.', 'e4 puts a pawn in the center.']);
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
  expect(even.text).toEqual([
    'Stockfish expects 2... dxe4 3. Nc3 Nf6 4. Nxe4.',
    'exd5 puts a pawn in the center.',
  ]);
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
  expect(text).toEqual(['Stockfish expects 4. Bxc6.', 'Nf6 develops the knight.']);
});

it('copes with missing lines', () => {
  const { positions } = new Review(parse('1. e4 e5 *')[0], 'white');
  const pair = { best: cp(0, ''), played: cp(200, '') };
  expect(explain(positions[1], positions[2], pair, [], 'Mistake', 'white')).toEqual({ text: [], demos: [] });
});

/** The tactic named for a better line that White missed by playing something quiet. */
function missed(position: string, quiet: string, replies: string, line: string) {
  return last(fen(position, quiet), cp(500, line), cp(0, replies)).text;
}

it('names the tactic behind a missed win', () => {
  expect(missed('r3k3/8/8/1N6/8/8/7P/4K3 w - - 0 1', '1. h3', 'e8d8 e1e2', 'b5c7 e8e7 c7a8')).toEqual([
    'Nc7+ would have won a rook: 1... Ke7 2. Nxa8.',
    'It forks their king and their rook on a8.',
  ]);
  expect(missed('4q3/8/8/4k3/8/8/7P/R5K1 w - - 0 1', '1. h3', 'e5d6 g1h2', 'a1e1 e5d6 e1e8')[1]).toBe(
    'It attacks their king, with their queen on e8 behind it.',
  );
  expect(missed('4k3/7p/8/4n3/8/8/5P1P/R5K1 w - - 0 1', '1. h3', 'e8e7 g1g2', 'a1e1 h7h6 f2f4 e8d7 f4e5')[1]).toBe(
    'It pins their knight on e5 to their king.',
  );
  expect(missed('r6k/7p/8/8/4N3/8/6BP/6K1 w - - 0 1', '1. h3', 'a8b8 g1h2', 'e4c5 h7h6 g2a8')[1]).toBe(
    'It uncovers an attack on their rook on a8 from the bishop on g2.',
  );
  expect(
    missed(
      'r4rk1/1p2bpp1/p1n1pn1p/3p4/3P4/P1NQ1NB1/1qP2PPP/R4RK1 w - - 0 15',
      '15. h3',
      'b2b6 g1h1',
      'f1b1 b2a1 b1a1',
    ),
  ).toEqual(['Rfb1 would have won a queen for a rook: 15... Qxa1 16. Rxa1.', 'It traps their queen on b2.']);
});

it('names a tactic that follows a sacrifice', () => {
  const position = '2r3k1/2p3pp/p1NbR3/1p1P4/8/5P1P/PP6/5K2 w - - 1 32';
  expect(missed(position, '32. f4', 'd6f8 f1f2', 'e6d6 c7d6 c6e7 g8f7 e7c8')[1]).toBe(
    'Ne7+ forks their king and their rook on c8.',
  );
});

it('names the tactic a mistake allows', () => {
  const { text } = last(
    fen('r3k3/7p/8/1N6/8/8/7P/4K3 b - - 0 1', '1... h6'),
    cp(-300, 'a8b8 b5d4'),
    cp(300, 'b5c7 e8e7 c7a8'),
    'black',
  );
  expect(text).toEqual([
    'Nc7+ forks your king and your rook on a8.',
    'After 2. Nc7+ Ke7 3. Nxa8, you lose a rook.',
    'Rb8 attacks the knight on b5.',
  ]);
});

it('does not name a fork the line never cashes in', () => {
  const { text } = last(
    fen('r3k3/7p/8/1N6/8/8/7P/4K3 b - - 0 1', '1... h6'),
    cp(-300, 'a8b8 b5d4'),
    cp(300, 'b5c7 e8d7 e1e2 d7c7'),
    'black',
  );
  expect(text.join(' ')).not.toContain('fork');
});

it('says what good moves do', () => {
  const does = (pgn: string, line: string) => {
    const { positions } = new Review(parse(pgn)[0], 'white');
    const score = cp(0, `${positions.at(-1)!.moves.at(-1)} ${line}`);
    return last(pgn, score, cp(0, line)).text.join(' ');
  };
  expect(does('1. e4 *', 'e7e5 g1f3')).toBe('This puts a pawn in the center.');
  expect(does('1. e4 e5 2. Nf3 *', 'b8c6 f1b5')).toBe('This develops the knight.');
  expect(does('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O *', 'g8f6 d2d3')).toBe('This gets the king castled.');
  expect(does('1. e4 e5 2. Bc4 Nc6 3. Qh5 g6 *', 'h5f3 g8f6')).toBe('This stops Qxf7# and attacks the queen on h5.');
  expect(does('1. e4 e5 2. Bc4 Nc6 3. Qh5 g6 4. Qf3 *', 'g8f6 g1e2')).toBe('This moves the queen out of danger.');
  expect(does('1. e4 d5 2. exd5 Qxd5 3. Nc3 *', 'd5a5 d2d4')).toBe('This attacks the queen on d5 and develops the knight.');
  expect(does('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Bxc6 dxc6 *', 'd2d3 f7f6')).toBe('This wins back a bishop.');
});

it('says what the better move does when no material is at stake', () => {
  const { text } = last('1. e4 e5 2. Nf3 a6 *', cp(20, 'b8c6 f1c4 g8f6 d2d3'), cp(150, 'd2d4 e5d4 f3d4 g8f6'));
  expect(text).toEqual(['Stockfish expects 3. d4 exd4 4. Nxd4 Nf6.', 'Nc6 develops the knight.']);
});

it('describes castling as the better move', () => {
  const { text } = last(
    '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. h3 *',
    cp(100, 'e1g1 g8f6 d2d3 d7d6'),
    cp(-60, 'g8f6 d2d3 d7d6 b1c3'),
  );
  expect(text.at(-1)).toBe('O-O gets the king castled.');
});
