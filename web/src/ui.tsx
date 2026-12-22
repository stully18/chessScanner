import type { ReactNode } from 'react';

import type { Grade } from './review.ts';

export const GRADES: Record<Grade, string> = {
  Best: '#34D399',
  Good: '#86EFAC',
  Inaccuracy: '#FBBF24',
  Mistake: '#FB923C',
  Blunder: '#F87171',
  'Allows mate': '#F87171',
  'Missed mate': '#FB923C',
  'Found mate': '#22D3EE',
};

export function Badge({ children, color }: { children: ReactNode; color: string }) {
  return (
    <span className="badge" style={{ background: color }}>
      {children}
    </span>
  );
}

interface ShellProps {
  account?: string;
  onBack?: () => void;
  training?: boolean;
  children: ReactNode;
}

/** The page frame. `onBack` is set while a game or the training puzzles are open. */
export function Shell({ account, onBack, training, children }: ShellProps) {
  const reviewing = !!onBack && !training;
  return (
    <div className="shell">
      <header>
        <span className="logo" aria-hidden="true">
          ♞
        </span>
        <span className="heading">chessScanner</span>
        <nav>
          <button className={onBack ? 'tab' : 'tab active'} aria-current={onBack ? undefined : 'page'} onClick={onBack}>
            Library
          </button>
          <button
            className={reviewing ? 'tab active' : 'tab'}
            aria-current={reviewing ? 'page' : undefined}
            disabled={!reviewing}
            title={reviewing ? undefined : 'Open a game to review it'}
          >
            Reviewer
          </button>
        </nav>
        {account && <span className="account">● {account}</span>}
      </header>
      {children}
    </div>
  );
}

export function saveFile(name: string, content: BlobPart) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/x-chess-pgn' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
