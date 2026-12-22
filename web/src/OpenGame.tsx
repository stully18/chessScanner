import type { Color } from 'chessops/types';
import { useState } from 'react';

import { parse, type PgnGame, Review, sideFor } from './review.ts';

const name = ({ headers }: PgnGame, i: number) =>
  `${i + 1}. ${headers.get('White')} – ${headers.get('Black')}   ${headers.get('Result')}`;

/** Paste or open a PGN, then choose the game and the side to sit on. */
export function OpenGame({ player, onOpen }: { player: string; onOpen: (review: Review) => void }) {
  const [text, setText] = useState('');
  const [games, setGames] = useState<PgnGame[]>([]);
  const [chosen, setChosen] = useState(0);
  const [side, setSide] = useState<Color>('white');
  const [error, setError] = useState('');

  function attempt(action: () => void) {
    setError('');
    try {
      action();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  function read(pgn: string) {
    setText(pgn);
    setGames([]);
    setError('');
    if (!pgn.trim()) return;
    attempt(() => {
      const found = parse(pgn);
      setGames(found);
      choose(0, found);
    });
  }

  function choose(i: number, from = games) {
    setChosen(i);
    setSide((current) => sideFor(from[i], player) ?? current);
  }

  return (
    <form
      className="open"
      onSubmit={(event) => {
        event.preventDefault();
        attempt(() => onOpen(new Review(games[chosen], side)));
      }}
    >
      <label>
        PGN file
        <input
          type="file"
          accept=".pgn,.txt,application/x-chess-pgn"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) file.text().then(read, () => setError('That file could not be read.'));
          }}
        />
      </label>
      <label>
        Or paste a PGN
        <textarea rows={10} value={text} onChange={(event) => read(event.target.value)} spellCheck={false} />
      </label>
      {error && <p role="alert">{error}</p>}
      {games.length > 1 && (
        <label>
          Game
          <select value={chosen} onChange={(event) => choose(Number(event.target.value))}>
            {games.map((game, i) => (
              <option key={i} value={i}>
                {name(game, i)}
              </option>
            ))}
          </select>
        </label>
      )}
      <fieldset>
        <legend>Your side</legend>
        {(['white', 'black'] as const).map((color) => (
          <label key={color}>
            <input type="radio" name="side" checked={side === color} onChange={() => setSide(color)} />
            {games[chosen]?.headers.get(color === 'white' ? 'White' : 'Black')?.replace(/^\?$/, '') ||
              (color === 'white' ? 'White' : 'Black')}{' '}
            <span className="muted">{color}</span>
          </label>
        ))}
      </fieldset>
      <button className="primary" disabled={!games.length}>
        Review game
      </button>
    </form>
  );
}
