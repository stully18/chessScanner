// Copies only the lite Stockfish builds into the site. The full builds are about 94 MB each.
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';

const from = new URL('../node_modules/stockfish/', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('package.json', from), 'utf8'));
const source = readFileSync(new URL('../src/browserEngine.ts', import.meta.url), 'utf8');
if (!source.includes(`'/engine/${version}/'`)) {
  throw new Error(`Update the engine folder in src/browserEngine.ts to ${version}.`);
}
const root = new URL('../public/engine/', import.meta.url);
rmSync(root, { recursive: true, force: true });
const to = new URL(`${version}/`, root);
mkdirSync(to, { recursive: true });
for (const name of ['stockfish-19-lite', 'stockfish-19-lite-single']) {
  for (const type of ['js', 'wasm']) cpSync(new URL(`bin/${name}.${type}`, from), new URL(`${name}.${type}`, to));
}
cpSync(new URL('Copying.txt', from), new URL('Copying.txt', to));
