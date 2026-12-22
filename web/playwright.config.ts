import { defineConfig } from '@playwright/test';

// Runs the built site, once with the threaded engine and once with the fallback.
const site = (name: string, port: number, env: Record<string, string>) => ({
  project: { name, use: { baseURL: `http://localhost:${port}` } },
  server: { command: `npx vite preview --port ${port} --strictPort --bypass-lock`, port, env, reuseExistingServer: false },
});
const sites = [site('threaded', 4181, {}), site('single', 4182, { NO_ISOLATION: '1' })];

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  use: { viewport: { width: 1280, height: 860 } },
  projects: sites.map(({ project }) => project),
  webServer: sites.map(({ server }) => server),
});
