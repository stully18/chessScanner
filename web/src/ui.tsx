import { type ReactNode, useSyncExternalStore } from 'react';

import { Icon, type IconName } from './icons.tsx';
import type { Grade } from './review.ts';

export const GRADES: Record<Grade, string> = {
  Brilliant: '#22D3EE',
  Best: '#34D399',
  Book: '#D6B48A',
  Good: '#86EFAC',
  Inaccuracy: '#FBBF24',
  Mistake: '#FB923C',
  Blunder: '#F87171',
  'Allows mate': '#F87171',
  'Missed mate': '#FB923C',
  'Found mate': '#A78BFA',
};

const text = (glyphs: string) =>
  `<text x="82" y="19" text-anchor="middle" dominant-baseline="central" font-size="27" font-weight="800">${glyphs}</text>`;

/** What the board draws on the moved piece, inside a circle at (82, 18) with radius 19. */
export const ICONS: Record<Grade, string> = {
  Brilliant: text('!!'),
  Best: '<path d="M82 7l3.2 7.2 7.8.8-5.9 5.2 1.7 7.7-6.8-4-6.8 4 1.7-7.7-5.9-5.2 7.8-.8z"/>',
  Book: '<path d="M81 11c-3-2-7-2.5-11-2v17c4-.5 8 0 11 2zM83 11c3-2 7-2.5 11-2v17c-4-.5-8 0-11 2z"/>',
  Good: '<path d="M74 18.5l5.5 5.5 10.5-11" fill="none" stroke="#09100d" stroke-width="4.5"/>',
  Inaccuracy: text('?!'),
  Mistake: text('?'),
  Blunder: text('??'),
  'Allows mate': text('??'),
  'Missed mate': text('?'),
  'Found mate': text('#'),
};

interface BadgeProps {
  children: ReactNode;
  color: string;
  /** Adds the grade's board icon before the text. */
  grade?: Grade;
}

export function Badge({ children, color, grade }: BadgeProps) {
  return (
    <span className="badge" style={{ background: color }}>
      {grade && <svg viewBox="66 2 32 32" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ICONS[grade] }} />}
      {children}
    </span>
  );
}

export type Screen = 'library' | 'reviewer' | 'puzzles';

export interface Account {
  name: string;
  rating?: string;
}

const TABS: [Screen, string, IconName][] = [
  ['library', 'Library', 'library'],
  ['reviewer', 'Reviewer', 'reviewer'],
  ['puzzles', 'Puzzles', 'puzzle'],
];

interface ShellProps {
  screen: Screen;
  account?: Account;
  /** Whether a game has been opened, so there is something to review. */
  opened: boolean;
  onSelect: (screen: Screen) => void;
  /** Asks for another username. */
  onRename: () => void;
  children: ReactNode;
}

/** The page frame, shared by every screen. */
export function Shell({ screen, account, opened, onSelect, onRename, children }: ShellProps) {
  const phone = usePhone();
  const chip = account && (
    <>
      <span className="name">{account.name}</span>
      {account.rating && <span className="rating">{account.rating}</span>}
    </>
  );
  return (
    <div className="shell">
      <header className="top">
        <div>
          <span className="logo">
            <Icon name="knight" />
          </span>
          <span className="heading">chessScanner</span>
          <nav className="segments" aria-label="Screens">
            {TABS.map(([id, label, icon]) => {
              const locked = id === 'reviewer' && !opened;
              return (
                <button
                  key={id}
                  aria-current={id === screen ? 'page' : undefined}
                  disabled={locked}
                  title={locked ? 'Open a game to review it' : undefined}
                  onClick={() => id !== screen && onSelect(id)}
                >
                  <Icon name={icon} />
                  {label}
                </button>
              );
            })}
          </nav>
          {chip &&
            (phone ? (
              <button className="account" title="Change username" onClick={onRename}>
                {chip}
              </button>
            ) : (
              <span className="account">{chip}</span>
            ))}
        </div>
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

// The same width as the phone layout in style.css.
const PHONE = matchMedia('(max-width: 640px)');
const watch = (changed: () => void) => {
  PHONE.addEventListener('change', changed);
  return () => PHONE.removeEventListener('change', changed);
};

/** Whether the page uses its phone layout. Style alone covers most of it; this is for different content. */
export const usePhone = () => useSyncExternalStore(watch, () => PHONE.matches);

/** Whether the visitor asked their system for less motion. */
export const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
