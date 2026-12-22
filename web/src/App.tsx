import { useEffect, useState } from 'react';

import { Library } from './Library.tsx';
import type { Review } from './review.ts';
import { Reviewer } from './Reviewer.tsx';

export function App() {
  const [review, setReview] = useState<Review | null>(null);
  // An open game is a history entry, so the browser's Back button returns to the library.
  useEffect(() => {
    const close = () => setReview(null);
    addEventListener('popstate', close);
    return () => removeEventListener('popstate', close);
  }, []);
  return (
    <>
      <div hidden={!!review}>
        <Library
          onOpen={(opened) => {
            history.pushState(null, '');
            setReview(opened);
          }}
        />
      </div>
      {review && <Reviewer review={review} onBack={() => history.back()} />}
    </>
  );
}
