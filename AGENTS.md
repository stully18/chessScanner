# Working on chessScanner

## Replies

Keep replies short enough to scan in a few seconds. Lead with the answer or outcome, then include only what the user needs to respond or make a decision. Use a few short bullets when helpful. Expand when the user asks for detail.

## Product direction

chessScanner is a free, local replacement for Chess.com's paid Game Review, for completed games of standard chess. It is a static website in `web/`, hosted on Vercel, with no server, cloud compute or accounts. Stockfish 19 lite runs in the visitor's browser through WebAssembly. Computers come first, and the site also fits phones. Players find games in public Chess.com archives or import a local PGN, replay from the starting position, investigate turning points from either side, and explore variations with local Stockfish.

It serves the owner's own games first, with a public release planned later. Avoid choices that would make that release harder.

The earlier Windows desktop app (Python, PySide6) is frozen. It stays in the repository and must keep building, but gets no new features.

When features compete, favor trustworthy move grades, then explanations of why a move mattered, then stats and game summaries, then polish. Keep opening a game, stepping through moves, and switching between the game and a variation responsive as analysis grows. Puzzles and move popularity are supporting features. Propose expanding them only when that makes reviewing a game better.

Analysis runs on local Stockfish, which on the website means in the visitor's browser. Cloud engines and AI services stay out, including for writing explanations. Live-game assistance is out of scope.

Today the website holds game and analysis data in memory, needs no login, and has no telemetry. The owner is open to changing these. Explain how a proposal improves game review and what it would change for users, and preserve current behavior until the owner approves it.

## Planning

Before any non-trivial change, send a short plan and wait for the owner's approval. Cover what the player will notice, the approach, the files involved, and any new dependency or network service. Typos, small obvious fixes, and read-only investigation need no plan. If the work outgrows the approved plan, check in again.

## Behavior to preserve

- Keep PGN import, replay, and explicit export usable offline and when the engine fails. Preserve the imported starting position and original game tree on export. Keep new branches and analysis session-only unless an approved plan adds saving.
- Start reviews at position zero with the selected player at the bottom by default. Preserve keyboard playback, board flipping, and turning-point navigation for both sides. Incoming analysis should leave the current position selected.
- Keep evaluations White-positive regardless of board orientation. Compare played and recommended moves from the same pre-move position. Keep provisional grades distinguishable from verified grades, and ground explanations in the board and engine line.
- Keep engine searches off the UI thread (a Web Worker on the web, outside the Qt thread on Windows) and keep archive I/O from blocking it. Preserve loaded games on a failed refresh, discard stale results after player, game, or variation changes, and clean up Stockfish when a review ends.
- On Windows, preserve the 4 GiB engine memory limit.
- Preserve the Windows x64 install and upgrade path, including Windows 10 version 1809 and newer and Windows 11. Installed upgrades require user approval and installer digest verification. Follow `THIRD_PARTY.md` when changing bundled dependencies or distribution.

## Repository map

Website (`web/`, TypeScript, React, Vite, chessops, chessground):

- `src/App.tsx` switches between the library (`Library.tsx`, `OpenGame.tsx` for PGN import) and the review screen (`Reviewer.tsx`, with `Summary.tsx`, `Board.tsx`, `Momentum.tsx` and `Moves.tsx`). `ui.tsx` holds the page header, shared pieces and grade colors, `icons.tsx` the icons, `style.css` the styling. The look is the owner's Google Stitch design, cream and royal purple: every color is a variable in the `:root` block of `style.css`, and the fonts (Outfit, Hanken Grotesk, Source Code Pro) are self-hosted in `public/fonts`. The header has two tabs, Library and Puzzles. A review belongs to the library and has its own Game summary and Move-by-move tabs. Below 640 pixels the phone layout takes over: mostly the phone section of `style.css`, plus `usePhone()` in `ui.tsx` where the content differs.
- `src/review.ts` handles PGN parsing, review state, and grading. `src/engine.ts` shares a review's searches between a few Stockfish engines over UCI, and `src/browserEngine.ts` runs each in a Web Worker and decides how many the device gets. `src/explain.ts` turns engine lines into the reasons shown with a move, using rules only, and `src/brilliant.ts` decides Brilliant moves. `src/summary.ts` works out accuracy and key moments once a review is complete.
- `src/openings.ts` reads the opening names in `src/openings.tsv`, and `Review.recognize()` marks Book moves with them.
- `src/archive.ts` handles public Chess.com requests.
- `src/puzzles.ts` and `src/Puzzles.tsx` provide Lichess training puzzles and the session's counts. `src/popularity.ts` finds the most played move in loaded games only, because a public site can't hold a Lichess token.
- `tests/` holds Vitest tests and `e2e/` Playwright tests. `vercel.json` sets the hosting headers, and `scripts/` copies the engine and records parity data.

`main` is the live site and other branches get Vercel previews. `.github/workflows/web.yml` tests the site.

Windows app (frozen, Python 3.12, PySide6 Qt Widgets, python-chess):

- `app.py` owns the desktop entry point and review screen. `board.py` and `studio.py` provide board rendering and interaction, momentum, and move-list widgets.
- `library.py` owns the game library and import controls. `archive.py` handles public Chess.com requests and archive data.
- `review.py` handles PGN parsing, review state, and evaluation interpretation. `runtime.py` coordinates background work and `engine.py` runs Stockfish over UCI.
- `puzzles.py` provides Lichess training puzzles. `popularity.py` shows the most played move from loaded games, or from the Lichess explorer when `LICHESS_TOKEN` is set.
- `smoke.py` holds the offline end-to-end check behind `--smoke-test`.
- `updates.py`, `build.ps1`, `installer.iss`, and `.github/workflows/windows.yml` cover updates, packaging, and installer checks.

Follow `README.md` and the implementation for current behavior. `DEVELOPMENT_PLAN.md` retains useful acceptance scenarios alongside early proposals such as C#/WPF that the shipped implementation superseded.

## Verification

For the website, run from `web/` with Node.js 22 or newer:

```sh
npm ci
npm run build
npm test
npx playwright install chromium
npm run test:browser
```

`npm run build` includes the type check. `npm run test:browser` tests the last build, so build first. For review interaction changes, check keyboard navigation and variation entry and return while analysis is running. Use a real browser or device for compatibility and phone claims.

For the Windows app:

- Run `python -m unittest discover -s tests -v` for Python changes. Set `STOCKFISH` to the executable path to include engine integration tests.
- Run `python app.py --smoke-test` for offline UI and engine changes. It does not cover puzzles or move popularity, which also have no Python unit tests, so check those directly.
- Verify packaging and updater changes through the Windows installer workflow. Use actual Windows evidence for compatibility, accessibility, and engine memory claims.
