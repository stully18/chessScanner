# chessScanner on the web

A static site. Stockfish 19 lite runs in the visitor's browser, so there is no server and no cloud compute.

Requires Node.js 22 or newer.

```sh
npm install
npm run dev
npm test
npm run build
```

`npm run dev` and `npm run build` copy the lite engine from the `stockfish` package into `public/engine/`. The threaded engine needs the isolation headers in `vercel.json`. Vite sends the same headers locally. Set `NO_ISOLATION=1` to try the single-threaded fallback.

On Vercel, set the project's root directory to `web`.
