import type { Options, Transport } from './engine.ts';

// The folder carries the package version, so browsers can cache these files permanently.
const FOLDER = '/engine/19.0.2/';

/** Threads need cross-origin isolation, which vercel.json turns on. */
export const threaded = () => globalThis.crossOriginIsolated === true;

const MAX_ENGINES = 3;
const HASH_MB = 128;

/** Shares half the processor between a few engines. Two searches at once beat one search with two threads. */
export function browserOptions(cores = navigator.hardwareConcurrency || 1): Options {
  const budget = Math.max(1, Math.floor(cores / 2));
  const engines = Math.min(MAX_ENGINES, budget);
  return { engines, threads: Math.floor(budget / engines), hashMb: Math.floor(HASH_MB / engines) };
}

export function openBrowserEngine(): Transport {
  const worker = new Worker(`${FOLDER}stockfish-19-lite${threaded() ? '' : '-single'}.js`);
  const transport: Transport = {
    send: (command) => worker.postMessage(command),
    onLine: () => {},
    onError: () => {},
    close: () => worker.terminate(),
  };
  worker.onmessage = ({ data }) => {
    if (typeof data === 'string') for (const line of data.split('\n')) transport.onLine(line.trim());
  };
  worker.onerror = (event) => transport.onError(new Error(event.message || 'Stockfish could not load.'));
  return transport;
}
