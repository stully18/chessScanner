import { useState } from 'react';

import { OpenGame } from './OpenGame.tsx';
import type { Review } from './review.ts';
import { Reviewer } from './Reviewer.tsx';
import { Shell } from './ui.tsx';

export function App() {
  const [review, setReview] = useState<Review | null>(null);
  if (review) return <Reviewer review={review} onBack={() => setReview(null)} />;
  return (
    <Shell>
      <main className="start card">
        <h1>Review a game</h1>
        <p className="muted">Stockfish runs on this computer. Your game is never uploaded.</p>
        <OpenGame onOpen={setReview} />
      </main>
    </Shell>
  );
}
