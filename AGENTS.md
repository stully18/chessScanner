# Working on chessScanner

## Replies

Keep replies short enough to scan in a few seconds. Lead with the answer or outcome, then include only what the user needs to respond or make a decision. Use a few short bullets when helpful. Expand when the user asks for detail.

## Product direction

chessScanner is an offline-capable desktop reviewer for completed games of standard chess. Players can find games in public Chess.com archives or import a local PGN, replay from the starting position, investigate turning points from either side, and explore variations with local Stockfish.

Prioritize deeper post-game study when features compete. Favor improvements that help players understand why a move mattered, compare plausible alternatives, or explore a position. Keep opening a game, stepping through moves, and switching between the game and a variation responsive as analysis grows.

Keep implementation within the current desktop and local-analysis scope. Agents may propose related expansions such as persistent study libraries, additional platforms, or new game sources. Explain how each proposal serves post-game study and what it would change for users. Implement scope expansions when the user directs them. The current product uses public archives without login, holds game and analysis data in memory, and has no telemetry, cloud analysis, or live-game assistance.

## Behavior to preserve

- Keep PGN import, replay, and explicit export usable offline and when the engine fails. Preserve the imported starting position and original game tree on export. Keep new branches and analysis session-only.
- Start reviews at position zero with the selected player at the bottom by default. Preserve keyboard playback, board flipping, and turning-point navigation for both sides. Incoming analysis should leave the current position selected.
- Keep evaluations White-positive regardless of board orientation. Compare played and recommended moves from the same pre-move position. Keep provisional grades distinguishable from verified grades, and ground explanations in the board and engine line.
- Keep archive I/O and engine searches off the Qt UI thread. Preserve loaded games on a failed refresh, discard stale results after player, game, or variation changes, and clean up Stockfish when a review ends. Preserve the Windows 4 GiB engine memory limit.
- Preserve the Windows x64 install and upgrade path, including Windows 10 version 1809 and newer and Windows 11. Installed upgrades require user approval and installer digest verification. Follow `THIRD_PARTY.md` when changing bundled dependencies or distribution.

## Repository map

- `app.py` owns the desktop entry point and review screen. `board.py` and `studio.py` provide board rendering and interaction, momentum, and move-list widgets.
- `library.py` owns the game library and import controls. `archive.py` handles public Chess.com requests and archive data.
- `review.py` handles PGN parsing, review state, and evaluation interpretation. `runtime.py` coordinates background work and `engine.py` runs Stockfish over UCI.
- `updates.py`, `build.ps1`, `installer.iss`, and `.github/workflows/windows.yml` cover updates, packaging, and installer checks.

Use Python 3.12, PySide6 Qt Widgets, and python-chess. Follow `README.md` and the implementation for current behavior. `DEVELOPMENT_PLAN.md` retains useful acceptance scenarios alongside early proposals such as C#/WPF that the shipped implementation superseded.

## Verification

- Run `python -m unittest discover -s tests -v` for code changes. Set `STOCKFISH` to the executable path to include engine integration tests.
- Run `python app.py --smoke-test` for offline UI and engine changes. For review interaction changes, check keyboard navigation and variation entry and return while analysis is running.
- Verify packaging and updater changes through the Windows installer workflow. Use actual Windows evidence for compatibility, accessibility, and engine memory claims.
