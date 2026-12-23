# Third-party components

The repository owner has not selected a project license. This needs settling before promoting the website publicly or distributing the Windows app.

## Website

Versions are pinned in [web/package.json](web/package.json) and `web/package-lock.json`. Visitors' browsers download these:

- [Stockfish.js](https://github.com/nmrugg/stockfish.js/tree/v19.0.2) (`stockfish` 19.0.2), GPL-3.0. A WebAssembly build of Stockfish 19. The site ships only the lite threaded and single-threaded builds, with Copying.txt beside them in `engine/19.0.2/`. The engine communicates over UCI from a Web Worker.
- [chessops](https://github.com/niklasf/chessops) 0.15.2, GPL-3.0-or-later, with its dependency [@badrap/result](https://github.com/badrap/result) 0.3.1, MIT. Rules and PGN.
- [chessground](https://github.com/lichess-org/chessground) (`@lichess-org/chessground` 10.5.0), GPL-3.0-or-later. The board, with its bundled Cburnett pieces by Colin M.L. Burnett.
- [React](https://github.com/react/react) `react` and `react-dom` 19.3.1, with `scheduler` 0.28.0, MIT.
- [Material Symbols](https://github.com/google/material-design-icons) by Google, Apache License 2.0. The icon outlines in `web/src/icons.tsx`, taken from `@material-symbols/svg-400` 0.51.0.
- [Chess opening names](https://github.com/lichess-org/chess-openings) by Lichess, CC0 1.0 (public domain). `web/src/openings.tsv` joins its files `a.tsv` to `e.tsv`, as of 2026-12-23.
- Outfit, Hanken Grotesk and Source Code Pro (latin subsets, taken from their `@fontsource-variable` packages), SIL Open Font License 1.1. Each font's license is beside it in `web/public/fonts`.

Serving the site distributes GPL code to visitors. Before promoting it, the owner must approve GPL-compatible terms, offer the matching corresponding source, including the engine build inputs, and keep the required notices. The built JavaScript does not currently carry the license notices of chessops, chessground, React or @badrap/result.

## Windows app

- [Stockfish 19](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19), GPLv3. The build uses the official universal Windows x86-64 archive. The installer retains the complete extracted release, including Copying.txt, AUTHORS, src and network retrieval scripts. See build.ps1 for the pinned URL and SHA-256. The engine communicates over UCI.
- [python-chess](https://github.com/niklasf/python-chess), installed as chess 1.11.2, GPLv3 or later. Provides rules, PGN, engine protocol and piece artwork. See [artwork credits](https://github.com/niklasf/python-chess#acknowledgments) for the Cburnett pieces by Colin M.L. Burnett, used under GPL terms.
- [Qt for Python](https://doc.qt.io/qtforpython-6/licenses.html), PySide6 Essentials and Shiboken6, dynamically loaded under open source terms including LGPLv3. Preserve users' ability to replace these libraries and debug modifications.
- Geist, Geist Mono and Sora from [Google Fonts](https://github.com/google/fonts/tree/main/ofl) use the SIL Open Font License 1.1. The installer includes each font and its license in the fonts folder.
- Python uses the PSF license. HTTPX and httpcore use BSD licenses. PyInstaller uses the GPL with its bootloader exception. Dependency notices and version metadata are collected during packaging.

The installer includes application source and build scripts. Before external distribution the owner must approve GPL-compatible distribution terms for the combined application, provide complete matching corresponding sources for covered components including Qt, Python bindings, chess and engine build inputs, and verify all bundled notices. Do not treat this development package as cleared for public release.
