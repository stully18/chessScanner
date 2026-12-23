import { type ReactNode, useSyncExternalStore } from 'react';

import { Icon, type IconName } from './icons.tsx';
import type { Grade } from './review.ts';

/** A badge's colors: what fills it, the text on that, and a strong version for text and dots on light surfaces. */
export interface Tone {
  fill: string;
  on: string;
  ink: string;
}

/** A grade's colors also include one for the board, which stays the same whatever surrounds it. */
export interface GradeTone extends Tone {
  mark: string;
}

const tone = (name: string): GradeTone => ({
  fill: `var(--${name}-fill)`,
  on: `var(--${name}-on)`,
  ink: `var(--${name}-ink)`,
  mark: `var(--${name}-mark)`,
});

export const GRADES: Record<Grade, GradeTone> = {
  Brilliant: tone('brilliant'),
  Best: tone('best'),
  Book: tone('book'),
  Good: tone('good'),
  Inaccuracy: tone('inaccuracy'),
  Mistake: tone('mistake'),
  Blunder: tone('blunder'),
  'Allows mate': tone('blunder'),
  'Missed mate': tone('mistake'),
  'Found mate': { fill: 'var(--accent)', on: 'var(--on-accent)', ink: 'var(--accent)', mark: 'var(--found-mark)' },
};

const NEUTRAL: Tone = { fill: 'var(--surface-hover)', on: 'var(--text)', ink: 'var(--muted)' };
/** The badge colors of a game's result for the player. */
export const RESULT_TONES = { Win: GRADES.Best, Loss: GRADES.Blunder, Draw: NEUTRAL, Unknown: NEUTRAL };

const text = (glyphs: string) =>
  `<text x="82" y="19" text-anchor="middle" dominant-baseline="central" font-size="27" font-weight="800">${glyphs}</text>`;

/** What the board draws on the moved piece, inside a circle at (82, 18) with radius 19. */
export const ICONS: Record<Grade, string> = {
  Brilliant: text('!!'),
  Best: '<path d="M82 7l3.2 7.2 7.8.8-5.9 5.2 1.7 7.7-6.8-4-6.8 4 1.7-7.7-5.9-5.2 7.8-.8z"/>',
  Book: '<path d="M81 11c-3-2-7-2.5-11-2v17c4-.5 8 0 11 2zM83 11c3-2 7-2.5 11-2v17c-4-.5-8 0-11 2z"/>',
  Good: '<path d="M74 18.5l5.5 5.5 10.5-11" fill="none" stroke="currentColor" stroke-width="4.5"/>',
  Inaccuracy: text('?!'),
  Mistake: text('?'),
  Blunder: text('??'),
  'Allows mate': text('??'),
  'Missed mate': text('?'),
  'Found mate': text('#'),
};

interface BadgeProps {
  children: ReactNode;
  tone: Tone;
  /** Adds the grade's board icon before the text. */
  grade?: Grade;
  /** Shows only an outline, for a grade that can still change. */
  provisional?: boolean;
}

export function Badge({ children, tone, grade, provisional }: BadgeProps) {
  return (
    <span
      className={provisional ? 'badge provisional' : 'badge'}
      style={provisional ? { color: tone.ink } : { background: tone.fill, color: tone.on }}
    >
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

// A review belongs to the library, so it has no tab of its own.
const TABS: [Exclude<Screen, 'reviewer'>, string, IconName][] = [
  ['library', 'Library', 'library'],
  ['puzzles', 'Puzzles', 'puzzle'],
];

interface ShellProps {
  screen: Screen;
  account?: Account;
  onSelect: (screen: Screen) => void;
  /** Asks for another username. */
  onRename: () => void;
  children: ReactNode;
}

/** The page frame, shared by every screen. */
export function Shell({ screen, account, onSelect, onRename, children }: ShellProps) {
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
              const current = id === screen || (id === 'library' && screen === 'reviewer');
              return (
                <button
                  key={id}
                  aria-current={current ? 'page' : undefined}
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
