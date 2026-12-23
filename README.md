# chessScanner

A free game reviewer for standard chess, powered by Stockfish on your own computer. It is a static website in [web/](web/): Stockfish 19 lite runs in your browser, so there is no server, account or telemetry. It is designed for computers first and also fits phones. The earlier [Windows app](#windows-app) is frozen.

## Use the website

- Enter a Chess.com username and choose **Load games** to list recent public games. Filter by opponent, date, result, color or time class, load older months, or save a month as PGN. Select a game to review it.
- Or choose **Import PGN** to open a file or paste text, then pick the game and your side.
- The header has two tabs, **Library** and **Puzzles**. A review belongs to the library and has two tabs of its own: **Game summary**, and **Move-by-move** for each move's grade, explanation and the move list.
- A review opens on the **game summary**. Once every move has been analyzed, it shows each player's accuracy out of 100, how many moves earned each grade, and the key moments that swung the game. Select a count to list its moves, or a move to jump to it. You can choose **Start review** without waiting, and the **Game summary** tab (**Summary** on phones) brings it back. Accuracy measures how well a player's moves held on to their winning chances. It is tuned to land near Chess.com's, but won't match it exactly.
- Left and Right step through half-moves. Ctrl+Left and Ctrl+Right jump between turning points by either player. Home and End go to the first and last positions. While a review tab has the keyboard focus, Left and Right switch tabs, not moves. F flips the board. Drag or click a piece to try a variation, then return to the game.
- After each move, the board colors the move by its grade and adds an icon, which stays faded until the deeper check confirms a turning point. When Stockfish preferred another move, a purple arrow shows it next to a dashed red arrow for the move played. B shows the board before the move.
- Known opening moves are marked **Book**, and the review names the opening. Book replaces only Best, Good and Inaccuracy, so a named opening that loses material or gets mated still shows its mistakes.
- For inaccuracies, mistakes and blunders, the review says why when the engine line proves it, such as a lost piece or a forced mate. Otherwise it shows the line Stockfish expects. It names forks, pins, skewers, discovered attacks and trapped pieces, and says what good moves do, such as stopping a threat. **Brilliant** is rare: a sound piece sacrifice that clearly beats the best alternative when there was no easy win. **Show why** and **Show better line** play the moves on the board.
- A review runs up to three copies of Stockfish at once, using about half of your processor. Devices with fewer than four cores run one, so they take longer.
- Scores are White-positive. **Export PGN** saves the original game. Reviews and variations are lost when you close or reload the page.
- Opening the last game again from the same side continues its review, at the same move.
- **Puzzles** come from Lichess: the daily one, or random ones by difficulty. **Hint** highlights the piece to move, **Show solution** plays the rest of the line and **Retry** starts over. The **This session** card resets when you reload, and its streak and accuracy count only puzzles solved with no wrong move, hint or solution. **Most played move** in a review counts only the games you have loaded.

Your games are analyzed in the browser and are not uploaded. The site asks Chess.com for public archives and Lichess for puzzles.

## Run the website locally

Requires Node.js 22 or newer.

```sh
cd web
npm install
npm run dev
```

See [web/README.md](web/README.md) for tests and deployment. The components it ships are listed in [THIRD_PARTY.md](THIRD_PARTY.md). No project license has been chosen yet.

## Windows app

The desktop app is frozen: it stays here and keeps building, but gets no new features. The [installer](https://github.com/stully18/chessScanner/releases/latest/download/chessScanner-Setup-x64.exe) targets 64-bit Windows 10 (version 1809, build 17763 or newer) and Windows 11 on Intel or AMD processors. Run `winver` to check your Windows build. It uses Qt Widgets (PySide6), Python 3.12, python-chess and a local Stockfish subprocess. Qt and Python travel with the installer. The cross-platform stack allows the same UI and rules code to run in Linux development.

### Review a game

![Desktop game reviewer with Stockfish evaluations and move grades](docs/reviewer.png)


Run chessScanner from the Start menu. The app requests public archives for `stully18` on startup. Type a different username and press Enter to switch. Refresh checks for newer games. Dates use your local timezone. Filters cover loaded months, and entering a full date also requests relevant UTC months. Select an archive month or load older games to expand coverage. Monthly PGN saves the selected month through a file dialog.

Double-click a game or select it and press Enter. Offline, use **Import PGN** with a UTF-8 file. Choose a game and, when prompted, your color. Standard starting positions and custom FENs are supported. The selected player stays at the bottom.

- Left and Right step through half-moves. Ctrl+Left and Ctrl+Right jump between significant moves by either player. Select a move to go directly to it.
- Scores are White-positive. The white bar segment shows White's expected score, including half the draw probability. Click the momentum chart to seek to a position. The vertical line tracks the displayed position. The graph caps the range at ±6 pawns and keeps the exact evaluation above it. The move list identifies provisional and verified turning points. The largest verified swing jumps straight to the move.
- **Before move** (B) compares the played move in red with the engine choice in teal when they differ. F flips the board without changing the selected player. Home and End go to the first and last positions. Player clocks use recorded PGN times when available. Open **Engine details** for the continuation. Click two squares or drag a piece to try a move. Return to game discards the temporary line.
- **Export PGN** saves the original game, including existing PGN variations. New analysis and branches are session-only. Closing clears the library and reviews. There is no login, telemetry or remote analysis.

### Training puzzles

Open **Training Puzzles** from the games library. Solve the Lichess daily puzzle or choose a difficulty and load a random puzzle. If you're stuck, **Hint** highlights the piece to move. Puzzle loading requires internet access and works without a Lichess account.

### Updates

Install version 0.2.1 once to get the updater. Older versions need that manual upgrade. The installed app checks the public GitHub latest-release API when it starts. Use **Check for updates** in the library to retry. A newer stable release changes the button to **Update to v…**. Approve the download to verify the installer against GitHub's SHA-256 digest, run the per-user upgrade and restart the app. Export anything you need first because restarting clears the session. Offline use still works. No player or game information is sent to GitHub.

### Troubleshooting

403 means access was denied. Check your network or proxy. For 404 check the username. Wait for rate limits to expire before retrying. Recent games can take time to appear upstream. Failed refreshes preserve loaded results. Unsupported rulesets and missing PGNs cannot be reviewed.

If analysis fails, replay and export remain available. Close and reopen the review. On Windows check that the installed engine remains present and security policies allow child processes and Job Objects. Reinstall from a trusted package if necessary. Stockfish is updated only as part of an approved application update.

### Development

Use Python 3.12 in a virtual environment.

```sh
python -m pip install -r requirements.txt
python app.py
python -m unittest discover -s tests -v
```

For source builds install Stockfish on PATH or set STOCKFISH to the executable path. Setting STOCKFISH enables integration tests. Set LONG_GAME=1 for the full second fixture. Run `python app.py --smoke-test` for offline UI and engine verification. Use QT_QPA_PLATFORM=offscreen on headless Linux. The fixtures are two public December 2026 Chess.com games with unrelated API fields removed.

The first pass budgets 120 ms per position. Candidate checks and variations use 500 ms per search. The provisional inaccuracy, mistake and blunder cutoffs are 6, 15 and 30 percentage points of expected score lost. Forced mates receive separate handling. Scores vary with hardware and search time. No performance rating or Brilliant label is inferred.

### Build and release

In a clean Windows 11 x64 checkout, activate a fresh Python 3.12 x64 virtual environment, install Inno Setup 6.3 or newer and run `./build.ps1` in PowerShell. The build verifies the pinned Stockfish 19 archive, runs tests, freezes the app and produces `dist/chessScanner-Setup-x64.exe`. The Windows workflow also installs, launches twice offline and uninstalls on Windows Server 2022 and 2025 runners. Use Windows Settings → Apps → Installed apps to uninstall.

This is an unsigned development build. Before redistribution complete the licensing checks in [THIRD_PARTY.md](THIRD_PARTY.md), signing and SmartScreen review. Follow [the acceptance plan](DEVELOPMENT_PLAN.md) on clean Windows 10 and Windows 11 hardware, including peak job memory, high contrast, Narrator, reduced motion, 100–200% scaling, public archive access and playback latency on low- and high-core machines. Hosted runner tests alone cannot establish those results.
