@AGENTS.md

# The idea

chessScanner is a free, local replacement for Chess.com's paid Game Review. After a game, the player opens it here and gets what they would have paid for: trustworthy move grades, clear explanations, and useful stats, powered by Stockfish on their own PC.

It is built for the owner's own games first, with a public release planned later. The owner's needs settle priorities today. Avoid choices that would make a public release harder, such as features that only work for one username.

This file holds the owner's current direction. Where it conflicts with `AGENTS.md`, this file wins.

## What to prioritize

1. **Grades the player can trust.** A wrong or overconfident label costs more than a missing one.
2. **Explanations of why.** Say what the move allowed or missed, backed by the board and engine line. Naming the better move is only a start.
3. **Stats and game summaries** that show how each side played.
4. **Polish and speed** comparable to a paid product.

Chess.com's review is the benchmark for what players expect. Use original wording, artwork, and branding. Ratings estimates and labels such as Brilliant are in scope, but need the evidence and calibration described in sections 6 and 9 of `DEVELOPMENT_PLAN.md` before they ship.

Puzzles and move popularity are supporting features. Propose expanding them only when that makes reviewing a game better.

## Firm rule and open questions

**Firm: analysis runs on local Stockfish.** Cloud engines and AI services stay out, including for writing explanations.

These describe the app today, and the owner is open to changing them:

- Reviews and variations are lost on close.
- There are no accounts or telemetry.
- Windows is the only supported platform.

Propose a change to one of these when it clearly serves the idea above. Preserve the current behavior until the owner approves a plan that changes it.

# How to work with me

**Plan first.** Before any non-trivial change, send a short plan and wait for approval: what the player will notice, the approach, the files involved, and any new dependency or network service. Typos, small obvious fixes, and read-only investigation need no plan. If the work outgrows the approved plan, stop and check in.

# Things the code won't tell you quickly

- **Grading** lives in `classify()` in `review.py`. Its cutoffs are expected score lost by the player who moved. A new grade may also need a color in `GRADES` (`studio.py`) and a place in `TURNS` (`review.py`), which controls turning-point navigation and which moves get the deeper check.
- **Stale results** are dropped by comparing `Window.token` for games and `Review.revision` for variations. New background work that updates a review needs the same protection.
- **Network use** beyond the Chess.com archives: `puzzles.py` calls Lichess, `popularity.py` calls the Lichess explorer only when `LICHESS_TOKEN` is set (otherwise it counts loaded games), and `updates.py` calls GitHub. Lichess requests share `Runtime.lichess_lock` and its cooldown.
- **Test gaps:** puzzles and move popularity have no automated tests, and the smoke test skips them.
- **Releases:** the version is set in both `updates.py` and `installer.iss`. Pushing a `v*` tag builds the installer and creates a draft GitHub release.
- **Before promoting a public release:** choosing a project license, the checks in `THIRD_PARTY.md`, and installer signing are still open.

## Running on headless Linux

Use a Python 3.12 virtual environment with `requirements.txt` installed. On Ubuntu, Qt and the engine also need:

```sh
apt-get install -y libegl1 libgl1 libxkbcommon0 libdbus-1-3 libfontconfig1 libglib2.0-0 stockfish
export QT_QPA_PLATFORM=offscreen STOCKFISH=/usr/games/stockfish
```

Then run the checks in `AGENTS.md`. Ubuntu's Stockfish is older than the bundled Stockfish 19, so confirm grading changes against version 19.
