# chessScanner on the web

A static site. Stockfish 19 lite runs in the visitor's browser, so there is no server and no cloud compute.

Requires Node.js 22 or newer.

```sh
npm install
npm run dev
```

## Test

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

`npm run build` type checks and builds into `dist/`. `npm run test:browser` checks the last build in Chromium on ports 4181 and 4182, with both the threaded and single-threaded engines. `npm test` includes a comparison with `tests/parity.json`, the Windows app's answers. Regenerate it from the repository root with `python web/scripts/parity.py`.

`.github/workflows/web.yml` runs these steps.

## Engine

`npm run dev` and `npm run build` copy the lite engine from the `stockfish` package into `public/engine/`. When upgrading that package, update the folder in `src/browserEngine.ts`; the copy script stops if they differ.

The threaded engine needs the COOP/COEP headers in `vercel.json`. Vite sends the same headers locally. Without them the site uses the single-threaded engine. Set `NO_ISOLATION=1` when running `npm run dev` or `npm run preview` to try that.

## Deploy

On Vercel, set the project's root directory to `web`. `main` is the live site and other branches get previews.

Chess.com's bot protection challenges automated browsers, so check live game loading by hand on a preview. Don't try to evade it.

Open `/?player=name` to go straight to a player's games.
