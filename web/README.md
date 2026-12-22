# chessScanner on the web

A static site. Stockfish 19 lite runs in the visitor's browser, so there is no server and no cloud compute.

Requires Node.js 22 or newer.

```sh
npm install
npm run dev
npm test
npm run build
npm run test:browser
```

`npm run dev` and `npm run build` copy the lite engine from the `stockfish` package into `public/engine/`. The threaded engine needs the isolation headers in `vercel.json`. Vite sends the same headers locally. Set `NO_ISOLATION=1` to try the single-threaded fallback.

`npm run test:browser` checks the last build in Chromium, with both the threaded and single-threaded engines. `scripts/parity.py` records the answers of the Windows app that the port is tested against.

Open `/?player=name` to go straight to a player's games.

On Vercel, set the project's root directory to `web`.
