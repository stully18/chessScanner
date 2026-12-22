import { useEffect, useState } from 'react';

import type { ArchiveGame } from './archive.ts';
import { Library } from './Library.tsx';
import { Puzzles } from './Puzzles.tsx';
import type { Review } from './review.ts';
import { Reviewer } from './Reviewer.tsx';

/** An opened game, with a way to read the games loaded in the library. */
interface Opened {
  review: Review;
  games: () => ArchiveGame[];
}

export function App() {
  const [screen, setScreen] = useState<Opened | 'puzzles' | null>(null);
  // An open game or the puzzles are a history entry, so the browser's Back button returns to the library.
  useEffect(() => {
    const close = () => setScreen(null);
    addEventListener('popstate', close);
    return () => removeEventListener('popstate', close);
  }, []);
  function show(next: Opened | 'puzzles') {
    history.pushState(null, '');
    setScreen(next);
  }
  const back = () => history.back();
  return (
    <>
      <div hidden={!!screen}>
        <Library onOpen={(review, games) => show({ review, games })} onTraining={() => show('puzzles')} />
      </div>
      {screen === 'puzzles' && <Puzzles onBack={back} />}
      {screen && screen !== 'puzzles' && <Reviewer review={screen.review} games={screen.games} onBack={back} />}
    </>
  );
}
