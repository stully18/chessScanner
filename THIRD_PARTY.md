# Third-party components

- [Stockfish 19](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19), GPLv3. The build uses the official universal Windows x86-64 archive. The installer retains the complete extracted release, including Copying.txt, AUTHORS, src and network retrieval scripts. See build.ps1 for the pinned URL and SHA-256. The engine communicates over UCI.
- [python-chess](https://github.com/niklasf/python-chess), installed as chess 1.11.2, GPLv3 or later. Provides rules, PGN, engine protocol and piece artwork. See [artwork credits](https://github.com/niklasf/python-chess#acknowledgments) for the Cburnett pieces by Colin M.L. Burnett, used under GPL terms.
- [Qt for Python](https://doc.qt.io/qtforpython-6/licenses.html), PySide6 Essentials and Shiboken6, dynamically loaded under open source terms including LGPLv3. Preserve users' ability to replace these libraries and debug modifications.
- Geist, Geist Mono and Sora from [Google Fonts](https://github.com/google/fonts/tree/main/ofl) use the SIL Open Font License 1.1. The installer includes each font and its license in the fonts folder.
- Python uses the PSF license. HTTPX and httpcore use BSD licenses. PyInstaller uses the GPL with its bootloader exception. Dependency notices and version metadata are collected during packaging.

The installer includes application source and build scripts. Before external distribution the owner must approve GPL-compatible distribution terms for the combined application, provide complete matching corresponding sources for covered components including Qt, Python bindings, chess and engine build inputs, and verify all bundled notices. The repository owner has not selected a project license. Do not treat this development package as cleared for public release.
