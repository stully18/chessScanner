import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

const MONTH = readFileSync(new URL('../../tests/month.json', import.meta.url), 'utf8');
const { games } = JSON.parse(MONTH);
const player: string = games[0].white.username;
const base = `https://api.chess.com/pub/player/${player.toLowerCase()}/games/`;
const headers = { 'access-control-allow-origin': '*' };

test.beforeEach(async ({ page }) => {
  await page.route('https://api.chess.com/**', (route) => {
    const url = route.request().url();
    if (url === `${base}archives`) {
      return route.fulfill({ headers, json: { archives: [`${base}2026/11`, `${base}2026/12`] } });
    }
    if (url === `${base}2026/12`) return route.fulfill({ headers, body: MONTH });
    if (url === `${base}2026/11`) return route.fulfill({ headers, json: { games: [] } });
    if (url === `${base}2026/12/pgn`) return route.fulfill({ headers, body: games[0].pgn });
    return route.fulfill({ status: 404, headers });
  });
});

test('loads a bookmarked player, filters, and opens a game', async ({ page }) => {
  await page.goto(`/?player=${player}`);
  const rows = page.getByRole('table', { name: 'Recent games' }).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  await expect(page.getByText('Loaded 2/2 months')).toBeVisible();

  await page.getByLabel('Color').selectOption('White');
  const filtered = games.filter((g: any) => g.white.username === player).length;
  await expect(rows).toHaveCount(filtered);
  await page.getByLabel('Color').selectOption('');
  const summary = page.getByRole('region', { name: 'Summary of the games shown' }).locator('.figure');
  await expect(summary.first()).toHaveText('2');
  await page.getByLabel('Opponent').fill('TITI');
  await expect(rows).toHaveCount(1);
  await expect(summary).toHaveText(['1', '1W · 0D · 0L']);
  await page.getByLabel('Opponent').fill('nobody');
  await expect(page.getByText('No loaded games match these filters.')).toBeVisible();
  await page.getByLabel('Opponent').fill('');

  await page.getByRole('button', { name: /titiloumpaloumpa/ }).click();
  await expect(page.getByText('Rapid  10+0')).toBeVisible();
  await expect(page.locator('.account')).toHaveText(`${player}478`);
  await page.goBack();
  await expect(rows).toHaveCount(2);

  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Monthly PGN' }).click();
  expect((await saving).suggestedFilename()).toBe(`${player}-2026-12.pgn`);
});

test('keeps loaded games when a refresh fails, and clears them for another player', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Review your Chess.com games' })).toBeVisible();
  await page.getByLabel('Chess.com username').fill(player);
  await page.getByRole('button', { name: 'Load games' }).click();
  const rows = page.getByRole('table', { name: 'Recent games' }).locator('tbody tr');
  await expect(rows).toHaveCount(2);
  // The form moved into the title row, and focus went with it.
  await expect(page.getByRole('button', { name: 'Refresh' })).toBeFocused();
  expect(page.url()).toContain(`?player=${player}`);

  await expect(page.getByRole('status')).toHaveText(/Archive ready/);
  await page.route('https://api.chess.com/**', (route) => route.fulfill({ status: 403, headers }));
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('status')).toHaveText(/Access denied/);
  await expect(rows).toHaveCount(2);

  await page.unroute('https://api.chess.com/**');
  await page.route('https://api.chess.com/**', (route) => route.fulfill({ status: 404, headers }));
  await page.getByLabel('Chess.com username').fill('someone-else');
  await page.getByRole('button', { name: 'Load games' }).click();
  await expect(page.getByRole('status')).toHaveText(/not found/);
  await expect(rows).toHaveCount(0);
  // With no games to list, there is no empty table either.
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('says so when the loaded months hold no games', async ({ page }) => {
  await page.route(`${base}2026/12`, (route) => route.fulfill({ headers, json: { games: [] } }));
  await page.goto(`/?player=${player}`);
  await expect(page.getByText('Loaded 2/2 months')).toBeVisible();
  await expect(page.getByText('No games in the loaded months.')).toBeVisible();
});
