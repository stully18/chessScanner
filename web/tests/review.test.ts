import { makePgn } from 'chessops/pgn';
import { describe, expect, it } from 'vitest';

import { classify, display, first, follow, fromUci, parse, play, Review, sanLine, type Score, sideFor, terminal } from '../src/review.ts';

const line = (pgn: string) => new Review(parse(pgn)[0], 'white');
const cp = (value: number, win: number, pv: string[] = []): Score => ({
  cp: value,
  mate: null,
  wdl: [win, 0, 1000 - win],
  depth: 1,
  pv,
});
const mate = (moves: number, pv: string[] = []): Score => ({
  cp: null,
  mate: moves,
  wdl: moves > 0 ? [1000, 0, 0] : [0, 0, 1000],
  depth: 1,
  pv,
});

describe('positions', () => {
  it('writes castling the way engines expect', () => {
    const { positions } = line('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O *');
    expect(positions.at(-1)!.moves.at(-1)).toBe('e1g1');
    expect(play(positions[6], fromUci(positions[6].pos, 'e1g1')!).keys).toEqual(positions[7].keys);
  });

  it('handles promotion from a custom start', () => {
    const { positions } = line('[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n1. a8=Q+ *');
    expect(positions[0].start).toBe('7k/P7/8/8/8/8/8/K7 w - - 0 1');
    expect(positions[1].moves).toEqual(['a7a8q']);
  });

  it('captures en passant', () => {
    const { positions } = line('1. e4 a6 2. e5 d5 3. exd6 *');
    expect(positions.at(-1)!.pos.board.get(35)).toBeUndefined();
  });

  it('rejects illegal and empty games', () => {
    expect(() => line('1. e5 *')).toThrow('Illegal move');
    expect(() => line('')).toThrow();
    expect(() => line('invalid')).toThrow();
  });

  it('ends the game on checkmate, stalemate and fivefold repetition', () => {
    const won = terminal(line('1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0').positions.at(-1)!)!;
    expect(display(won)).toBe('1-0');
    expect(won.wdl).toEqual([1000, 0, 0]);
    expect(terminal(line('[FEN "7k/8/6K1/8/8/8/8/5Q2 w - - 0 1"]\n\n1. Qf7 *').positions[1])!.result).toBe(
      '1/2-1/2',
    );
    let ply = line('1. e4 *').positions[0];
    ply = first(ply.pos);
    for (let i = 0; i < 16; i++) {
      expect(terminal(ply)).toBeUndefined();
      ply = play(ply, fromUci(ply.pos, ['g1f3', 'g8f6', 'f3g1', 'f6g8'][i % 4])!);
    }
    expect(terminal(ply)!.result).toBe('1/2-1/2');
  });
});

describe('export', () => {
  it('keeps the start position, variations, comments and clocks', () => {
    const pgn = `[White "A \\"B\\""]
[Black "C"]
[Result "1-0"]
[FEN "4k3/8/8/8/8/8/4P3/4K3 w - - 0 1"]

{ intro } 1. e4 $1 { [%clk 0:01:00] good } ( 1. e3 Kd7 ( 1... Ke7 2. e4 ) 2. Kd2 ) ( 1. Kd2 0000 ) 1... Kd7 1-0`;
    const saved = makePgn(parse(pgn)[0]);
    for (const part of ['A \\"B\\"', '[FEN "4k3', 'intro', '$1', '[%clk 0:01:00] good', '1... Ke7 2. e4', 'Kd2 --', '1-0']) {
      expect(saved).toContain(part);
    }
    expect(makePgn(parse(saved)[0])).toBe(saved);
  });
});

describe('engine lines', () => {
  it('stop at the end of the game or the first impossible move', () => {
    const start = line('1. e4 *').positions[0];
    expect(sanLine(start, ['f2f3', 'e7e5', 'g2g4', 'd8h4', 'a2a3'])).toBe('1. f3 e5 2. g4 Qh4#');
    expect(follow(start, ['e2e4', 'e2e4']).moves).toHaveLength(1);
  });
});

describe('review', () => {
  const GAME = '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';

  it('reads clocks and time controls', () => {
    const review = line('[TimeControl "600+5"]\n\n1. e4 {[%clk 0:09:55]} e5 {[%clk 0:09:58]} 2. Nf3 *');
    expect(review.control).toBe('10+5');
    expect(review.clocks).toEqual([
      { white: 600, black: 600 },
      { white: 595, black: 600 },
      { white: 595, black: 598 },
      { white: null, black: 598 },
    ]);
  });

  it('finds the side a player had, whatever the capitals', () => {
    const [game] = parse('[Black "Someone"]\n\n1. e4 *');
    expect(sideFor(game, 'sOMEONE')).toBe('black');
    expect(sideFor(game, 'nobody')).toBeNull();
  });

  it('moves between turning points and keeps the game apart from a variation', () => {
    const review = new Review(parse(GAME)[0], 'black');
    expect(review.cursor).toBe(0);
    review.score(0, cp(0, 500));
    review.score(1, cp(-500, 100));
    review.score(2, cp(500, 900));
    expect([...review.labels]).toEqual([[1, 'Blunder'], [2, 'Blunder']]);
    expect(review.jump(1)).toBe(1);
    expect(review.jump(-1)).toBeUndefined();
    review.seek(2);
    expect(review.jump(-1)).toBe(1);
    const { revision } = review;
    review.vary(follow(review.positions[2], ['g1f3']).ply);
    expect(review.revision).toBeGreaterThan(revision);
    expect([review.cursor, review.labels.size, review.branch!.moves.at(-1)]).toEqual([2, 2, 'g1f3']);
    review.seek(2);
    expect(review.branch).toBeNull();
  });

  it('prefers the deeper check over the first pass', () => {
    const review = line('1. e4 *');
    review.score(0, cp(0, 500));
    review.score(1, cp(-500, 100));
    review.verify(1, { best: cp(0, 500), played: cp(0, 490) });
    review.score(1, cp(-500, 100));
    expect(review.labels.get(1)).toBe('Good');
  });
});

describe('grades', () => {
  it('uses the expected score lost by the player who moved', () => {
    const grade = (loss: number) => classify(cp(0, 500), cp(-1, 500 - loss), 'a2a3', 'white');
    expect([59, 60, 149, 150, 299, 300].map(grade)).toEqual([
      'Good',
      'Inaccuracy',
      'Inaccuracy',
      'Mistake',
      'Mistake',
      'Blunder',
    ]);
    expect(classify(cp(0, 500), cp(1, 900), 'a7a6', 'black')).toBe('Blunder');
    expect(classify(cp(0, 500), cp(1, 900), 'a2a3', 'white')).toBe('Good');
    expect(classify(cp(0, 500, ['a2a3']), cp(0, 100), 'a2a3', 'white')).toBe('Best');
  });

  it('treats forced mates separately for both colors', () => {
    expect(classify(mate(2, ['d1h5']), cp(300, 900), 'a2a3', 'white')).toBe('Missed mate');
    expect(classify(mate(-2, ['d8h4']), cp(-300, 100), 'a7a6', 'black')).toBe('Missed mate');
    expect(classify(cp(0, 500), mate(-1), 'g2g4', 'white')).toBe('Allows mate');
    expect(classify(cp(0, 500), mate(1), 'g7g5', 'black')).toBe('Allows mate');
    expect(classify(cp(0, 500), mate(3), 'd1h5', 'white')).toBe('Found mate');
  });

  it('never calls a delivered checkmate a missed mate', () => {
    const [before, after] = line('[FEN "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1"]\n\n1. Qe8# *').positions;
    expect(classify(mate(1, ['f7f8']), terminal(after)!, after.moves[0], before.pos.turn)).toBe('Best');
  });
});
