# chessScanner product and development plan

## 1. Product scope

chessScanner is an offline-capable Windows desktop game reviewer. It downloads public Chess.com games when online and runs Stockfish locally. The main menu makes recent games easy to find. The review opens at the game's first position and lets the player replay every move or jump to significant moments for either side.

| Area | First-release behavior |
| --- | --- |
| Player | Default to `stully18`. Accept any public Chess.com username and show the active player throughout the library. |
| Library | Dense recent-games list with both pre-game ratings, colors, opponent, outcome, completion date, and time control. Browse the full monthly archive and import local PGNs. |
| Replay | Open at position zero. Keep the selected player's pieces at the bottom throughout playback and variations. |
| Analysis | Review every ply with local Stockfish. Show the advantage, played move, stronger move when available, and a one-sentence takeaway. |
| Navigation | Single arrows step one ply. Double arrows jump to turning points from both players. |
| Storage | Keep reviews, game responses, and variations in memory. Save a PGN only when the user explicitly exports it. |
| Distribution | One Windows x64 installer containing the desktop app, its required runtime, and Stockfish. |

Windows 11 x64 is the proposed first release target. Windows ARM64 and older Windows versions require their own compatibility checks before support is advertised. The game-review work builds on the existing repository. The earlier browser prototype is a reference for the API and engine experiments and should be assessed before reuse. This plan makes no implementation changes.

## 2. Main menu and library

- The username field and game list occupy the primary screen. Enter submits a username. Use a visible status for initial load, refresh, empty archives, and errors.
- Show games newest first using server completion timestamps. Display dates in the Windows local timezone and retain UTC internally. Use Win, Draw, and Loss text alongside color so the result is readable without color cues.
- Show active-player rating and opponent rating separately. Preserve a missing rating as unavailable. Map Chess.com result codes explicitly, including timeouts and draws, and handle unknown values without assigning a winner.
- Fetch the newest month first. Load older months through an archive selector and a **Load older games** action. Background-fetch additional months only to fill the first screen when recent months are sparse. Use a virtualized list for large histories.
- Filters for date, result, color, and time class apply to the loaded list. Show which months are loaded so a filtered list does not imply a complete search of the archive. A full-history search may stream results month by month on explicit request.
- Double-click or press Enter on a selected game to review it. Returning to the library restores the current filters, scroll position, and selection for the session. Selecting a different username cancels pending requests from the previous player.
- Multi-game PGN import opens a game picker. Use the selected username to determine orientation when possible. If it matches neither side, default to White at the bottom and allow the user to choose a side.

## 3. Chess.com API contract

Use HTTPS against `api.chess.com`. Public endpoints require no API key, account credentials, or scraping of the Chess.com website.

| Operation | Path | Handling |
| --- | --- | --- |
| List archived months | `GET /pub/player/{username}/games/archives` | Read the `archives` array. Validate the origin and path before following a URL. Sort months descending. |
| Get games for a month | `GET /pub/player/{username}/games/{YYYY}/{MM}` | Read `games`. Preserve the PGN, URL, end time, player data, result, rules, rated flag, and time-control fields. |
| Download monthly PGN | `GET /pub/player/{username}/games/{YYYY}/{MM}/pgn` | Use for an explicit monthly PGN download. The JSON response already carries individual PGNs for review. |

Use a descriptive application User-Agent. Normalize usernames for requests and comparisons, preserve display casing in the UI, and restrict outgoing URLs to the expected HTTPS origin. Handle redirects within the same trust boundary. Treat a game URL as the stable identity when present. Maintain an in-memory cache by player and month, reuse conditional request headers when available, and refresh the latest month on request. Avoid fetching an entire archive at launch.

Limit archive requests to one at a time. Set cancellation and timeouts. Honor `Retry-After` for HTTP 429 and use bounded backoff for transient failures. Surface 404, upstream 403, network or proxy failure, and incompatible responses separately. Existing results remain usable when refresh fails. Chess.com archives may lag behind recently completed games. Report an empty date filter separately from a failed or incomplete download.

Games using an unsupported variant or missing PGN remain visible with a reason review is unavailable. For today's games or another date filter, compare completion timestamps against local-day bounds and include adjacent UTC archive months when the date crosses a month boundary. Validate the contract with recorded fixtures and a live smoke check. The current Cloud task has fetched the API after adding `api.chess.com` to its allowlist. Installed Windows clients use their own network configuration. [Chess.com Published Data API](https://www.chess.com/news/view/published-data-api#pubapi-endpoint-player)

## 4. Review screen and interaction design

| Region | Primary content | Interaction |
| --- | --- | --- |
| Board | Selected player on the bottom, last-move square highlights, best-move arrow, player names and ratings | Click or drag a legal move to try a variation. Colors and coordinates track orientation. |
| Evaluation bar | White or Black advantage and a signed pawn evaluation, mate distance, or terminal result | Use a consistent White-positive numeric convention even when Black is on the bottom. Align the visual segments with board orientation. |
| Move navigation | Previous turning point, previous ply, next ply, next turning point | Left and Right step one ply. Proposed shortcuts for turning points are Ctrl+Left and Ctrl+Right. Mouse controls have accessible names and tooltips. |
| Move list | Numbered SAN moves, current selection, and compact turning-point markers | Click a move to seek directly. Scroll the current move into view. Keep the keyboard focus visible. |
| Review summary | Result, move-quality totals per side, and a short summary of the decisive swing | Update totals as analysis finishes. Selecting a turning point jumps to its position. |
| Move explanation | One sentence by default, with a detail panel for the principal variation, evaluation change, and search information | Keep detail collapsed initially. Selecting an engine line opens it as a temporary variation. |

Position zero comes from the PGN starting position, including supported custom FEN positions. Analysis completion never moves the board on its own. For move *n*, the evaluation bar represents the position after the played move. To keep the arrows interpretable, highlight the played move on that board, and show the competing best-move arrow in a one-click **Before move** overlay that restores the pre-move position. If the actual move was best, the takeaway can say so without displaying a duplicate arrow.

Turning points are ordered by ply and include both sides. Jump to the next or previous marker from the current ply and disable the control when no marker exists in that direction. Markers found in the initial pass can be shown as provisional until verified by the deeper search. Reclassification must not pull the user away from the selected position.

Use brief piece and bar transitions, targeting 100–150 ms for one-step playback. Holding an arrow key or jumping across several moves renders the destination immediately. Respect Windows reduced-motion preferences. Keep text and status labels readable at scaled display settings, and make evaluation and move quality understandable without relying on color. Variation mode clearly marks the starting ply and offers a single action to return to the original line. Review totals stay attached to the original game.

## 5. Local architecture

Proposed implementation uses C# on a supported .NET LTS version with WPF for the native Windows shell. Package the runtime with the app. Validate a retained-mode board with straightforward piece animation before adding a chart or other custom rendering. Use native controls for the archive list, menus, and keyboard accessibility.

| Component | Responsibility |
| --- | --- |
| Desktop shell | Window layout, responsive view models, keyboard routing, screen reader labels, and theme behavior. |
| Archive client | HTTP, archive discovery, retries, cancellation, normalized game records, and session-only caching. |
| Chess rules and PGN | Legal moves, SAN and UCI conversion, PGN game trees, starting positions, and outcome validation. Evaluate a maintained dependency and its license before selection. |
| Review session | Main line, cursor, orientation, transient variation branches, engine results, and turning-point index. |
| Engine host | Local Stockfish subprocess, UCI handshake, resource limits, search jobs, timeouts, recovery, and shutdown. |
| Review interpreter | Score normalization, move classifications, explanation templates, and aggregate review data. |

Run API requests, parsing of large archives, and engine searches off the UI thread. Use session and search identifiers to discard stale results when a player, game, or variation changes. Keep one active Stockfish process and reuse it within a review. On cancellation, stop and drain the active UCI search before reusing the engine. Restart a wedged engine and clean it up when leaving the app. Workflows for importing, replaying, and exporting games stay usable offline.

## 6. Analysis pipeline and resource budget

1. Parse the PGN, validate the main line, and reconstruct every position with its move history. Retain history when sending positions to Stockfish so repetition and draw rules are evaluated correctly. Determine terminal results from chess rules.
2. Start Stockfish with the UCI handshake and readiness checks. Set `Threads` to half the available logical processors rounded down, with a minimum of one, subject to the engine's advertised limit. Set `Hash` below the total budget, starting at 1024 MiB and tuning on measured Windows builds. Use a Windows Job Object to enforce a 4 GiB engine committed-memory ceiling inclusive of hash and other allocations. Verify this with the bundled executable. If the intended limit cannot be applied, report the issue before starting a search.
3. Analyze every played move, from the opening through the final position. Run an initial budgeted search across the game and stream position results to the screen as they finish. Give the currently viewed position priority without abandoning remaining work. Show progress as positions evaluated and indicate when refinement is underway.
4. At candidate turning points, compare the best move and played move from the same pre-move position with comparable search effort. Search the played move explicitly if needed. Use deeper searches and extra candidate lines selectively. Preserve the raw numerical or mate score, perspective, depth, WDL when available, and principal variation for review.
5. Classify moves with changes in expected score from the mover's perspective, using engine WDL when supported. Treat mate acquisition, loss of forced mate, and rule-defined game endings explicitly. Define and validate thresholds against fixture games before finalizing them. A **Brilliant** label requires evidence for an exceptional move, such as a sound sacrifice where plausible alternatives are materially worse. Keep low-confidence classifications provisional.
6. Build takeaways from verifiable board and engine facts. For example, “You played Qd2 and dropped from +0.9 to −1.4; Rxd7 was stronger.” Explain tactical patterns only when the line demonstrates them. Keep an expanded line for users who want to verify the claim.
7. Show the actual Chess.com rating in the library and review where available. Treat an estimated performance rating as a separate experimental feature gated on calibration against held-out games with known ratings and controls for time class and sample size. Display uncertainty and omit the estimate when evidence is insufficient. Stockfish does not return a player rating.
8. Analyze a user variation at the same resource budget. Prioritize the interactive search and resume the remaining main-line work afterward. A variation takes no place in the main-line review totals.

Record engine version and analysis settings in memory for the session. Use a pinned engine for regression checks and tolerate variation from multithreaded, time-limited searches. Use single-threaded fixed-budget runs for comparisons that need stability. [Official Stockfish documentation](https://official-stockfish.github.io/docs/stockfish-wiki/Home.html)

## 7. Packaging, licensing, and local data

- Produce one installer from a clean Windows build. Bundle a verified Stockfish release executable with broad x64 compatibility and matching license notices and corresponding source distribution materials. Evaluate an optimized build only after adding CPU capability checks and a compatible fallback. Pin release URLs and checksums in the build process.
- Use a self-contained .NET publish and evaluate a conventional Windows installer tool such as Inno Setup. Default to a per-user install. Provide a Start menu shortcut and a clean uninstall. Check executable signing and SmartScreen behavior before distributing broadly.
- Review dependency licenses before selecting the PGN and chess rules library. Keep release provenance and third-party notices with the installer. Never download or execute a replacement engine silently.
- Keep archive responses, parsed games, engine lines, reviews, and variations in memory. On changing games, release the prior review state after cancellation completes. Closing the application clears the session. Keep export behind an explicit action and let the user pick the destination.
- Include no account login, cloud review uploads, or telemetry in the first release. Chess.com receives public archive requests for the usernames entered.

## 8. Implementation milestones and acceptance checks

| Milestone | Deliverable | Acceptance check |
| --- | --- | --- |
| A. Desktop and API foundation | Native Windows shell and dense recent-games library | Load `stully18`, switch accounts mid-load, refresh, and browse older months. Verify ratings, outcome mapping, cancellation, and recoverable API failures. |
| B. PGN and replay | Import, move list, board playback, orientation, and keyboard navigation | Start at position zero on every open. Replay as White and Black. Verify castling, en passant, promotion, custom starts, malformed PGNs, and multi-game files. |
| C. Full-game engine integration | Verified engine package, search scheduling, progress, and evaluation | Review every ply in short and long fixture games. Verify thread selection, the configured memory ceiling, terminal states, cancellation, and engine crash recovery on Windows. |
| D. Review and variations | Turning-point navigation for both sides, arrows, evidence-backed takeaways, and in-memory branches | Find a fixture with turning points for both colors. Test jumping in both directions, returning from variations, showing the stronger move on the correct position, and preserving the cursor as results arrive. |
| E. Interaction and accessibility | Smooth animation, keyboard access, reduced motion, visual hierarchy, and error states | Check held-arrow behavior, 100–200% Windows scaling, high contrast, screen reader labels, and responsiveness while analyzing a long game. |
| F. Installer and release | Single installer plus user and troubleshooting docs | Install on clean Windows without Python, .NET, or Stockfish preinstalled. Run public archive and offline PGN flows, close and relaunch to verify review data was discarded, then uninstall. |

Proposed responsiveness targets are under 100 ms for a navigation input to begin updating the board during analysis, uninterrupted keyboard playback, and review opening as soon as the selected PGN is parsed. Measure on a modest x64 Windows machine and a higher-core system. Network delay and total engine time should be reported separately from UI responsiveness.

Before release, test slow and offline networks, rate limiting, game records with incomplete metadata, duplicate archive records, unsupported variants, invalid engine builds, and switching games during deep searches. Use fixture tests for parsing and interpretation and a real Windows installer smoke test for distribution. A Linux engine smoke test can verify UCI behavior during development. Windows-specific claiming of memory enforcement, accessibility, and installation requires Windows evidence.

## 9. Open design decisions

The first position at review start and turning points from both players are confirmed. The plan can proceed using the defaults below.

| Decision | Proposed default |
| --- | --- |
| How to show the stronger move | A **Before move** overlay shows the alternate arrow from its legal starting position. Confirm this in the first interactive prototype. |
| How aggressively to surface turning points | Include meaningful mistakes, forced-mate changes, and exceptional finds. Calibrate against sample games before exposing sensitivity settings. |
| What the 4 GB limit covers | Cap the Stockfish process at 4 GiB and measure desktop UI memory separately. |
| Rating estimates | Include only after calibration. Always show published game ratings when available. |
| Supported formats | Standard chess in the first release. List other rulesets with an explicit compatibility status. |
