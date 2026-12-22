import type { Options, Transport } from './engine.ts';

// The folder carries the package version, so browsers can cache these files permanently.
const FOLDER = '/engine/19.0.2/';

/** Threads need cross-origin isolation, which vercel.json turns on. */
export const threaded = () => globalThis.crossOriginIsolated === true;

export function browserOptions(): Options {
  const cores = navigator.hardwareConcurrency || 1;
  return { threads: Math.max(1, Math.floor(cores / 2)), hashMb: 128 };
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
