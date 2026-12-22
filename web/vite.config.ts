import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

import vercel from './vercel.json' with { type: 'json' };

// Send the same isolation headers locally as Vercel does, so the threaded engine runs.
// NO_ISOLATION=1 leaves them out, to exercise the single-threaded fallback.
const headers = process.env.NO_ISOLATION
  ? {}
  : Object.fromEntries(vercel.headers[0].headers.map(({ key, value }) => [key, value]));

export default defineConfig({
  plugins: [react()],
  server: { headers },
  preview: { headers },
});
