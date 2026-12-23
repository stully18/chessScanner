import { makePgn } from 'chessops/pgn';
import { useEffect, useState } from 'react';

import type { ArchiveGame } from './archive.ts';
import { Library } from './Library.tsx';
import { Puzzles } from './Puzzles.tsx';
import type { Review } from './review.ts';
import { Reviewer } from './Reviewer.tsx';
import { type Account, type Screen, Shell } from './ui.tsx';

/** An opened game, with a way to read the games loaded in the library. */
interface Opened {
  review: Review;
  games: () => ArchiveGame[];
}

/** The reviewing player, for games opened without loading a Chess.com account. */
function seated({ game, side }: Review): Account | undefined {
  const [name, rating] = side === 'white' ? ['White', 'WhiteElo'] : ['Black', 'BlackElo'];
  const known = game.headers.get(name);
  return known && known !== '?' ? { name: known, rating: game.headers.get(rating) } : undefined;
}

export function App() {
  const [screen, setScreen] = useState<Screen>('library');
  // The last opened game stays, so opening it again continues its review.
  const [opened, setOpened] = useState<Opened | null>(null);
  const [account, setAccount] = useState<Account>();
  // On phones the username box stays closed until the visitor taps their name.
  const [renaming, setRenaming] = useState(false);
  // Leaving the library adds one history entry, so the browser's Back button returns to it.
  useEffect(() => {
    const close = () => setScreen('library');
    addEventListener('popstate', close);
    return () => removeEventListener('popstate', close);
  }, []);
  useEffect(() => {
    scrollTo(0, 0);
  }, [screen]);
  function show(next: Screen) {
    if (next === 'library') {
      history.back();
      return;
    }
    if (screen === 'library') history.pushState(null, '');
    setScreen(next);
  }
  return (
    <Shell
      screen={screen}
      account={account ?? (opened && screen !== 'library' ? seated(opened.review) : undefined)}
      onSelect={show}
      onRename={() => {
        setRenaming(screen !== 'library' || !renaming);
        if (screen !== 'library') show('library');
      }}
    >
      <div hidden={screen !== 'library'}>
        <Library
          renaming={renaming}
          onRenaming={setRenaming}
          onAccount={setAccount}
          onOpen={(review, games) => {
            const last = opened?.review;
            const same = last?.side === review.side && makePgn(last.game) === makePgn(review.game);
            setOpened({ review: same ? last : review, games });
            show('reviewer');
          }}
        />
      </div>
      {screen === 'puzzles' && <Puzzles />}
      {screen === 'reviewer' && opened && (
        <Reviewer review={opened.review} games={opened.games} onBack={() => show('library')} />
      )}
    </Shell>
  );
}
