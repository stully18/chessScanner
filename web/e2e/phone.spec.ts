import { readFileSync } from 'node:fs';

import { type CDPSession, devices, expect, type Locator, type Page, test } from '@playwright/test';

// Safari on this phone leaves 664 pixels of height between its bars.
const { defaultBrowserType: _, ...phone } = devices['iPhone 13'];
test.use(phone);

const MONTH = readFileSync(new URL('../../tests/month.json', import.meta.url), 'utf8');
const { games } = JSON.parse(MONTH);
const player: string = games[0].white.username;
const base = `https://api.chess.com/pub/player/${player.toLowerCase()}/games/`;
const headers = { 'access-control-allow-origin': '*' };
const GAME = '[White "Ann"]\n[Black "Ben"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Screens' });
const title = (page: Page) => page.getByRole('region', { name: 'Move review' }).getByRole('heading');
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

/** Imports the game from the library, from Ann's side unless told otherwise. */
async function paste(page: Page, side = 'Ann') {
  await page.getByRole('button', { name: 'Import PGN' }).tap();
  await page.getByLabel('Or paste a PGN').fill(GAME);
  await page.getByRole('radio', { name: side }).check();
  await page.getByRole('button', { name: 'Review game' }).tap();
}

async function review(page: Page) {
  await page.goto('/');
  await paste(page);
  // The summary comes right after the board, ahead of the chart.
  const card = page.getByRole('region', { name: 'Game summary' });
  expect((await card.boundingBox())!.y).toBeLessThan((await page.locator('.plot').boundingBox())!.y);
  await fits(page);
  await page.getByRole('button', { name: 'Start review' }).tap();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(title(page)).toHaveText('Starting position');
}

/** The middle of a square, with White at the bottom. */
async function at(page: Page, square: string) {
  const box = (await page.locator('cg-board').boundingBox())!;
  const x = square.charCodeAt(0) - 97;
  const y = 8 - Number(square[1]);
  return { x: box.x + ((x + 0.5) * box.width) / 8, y: box.y + ((y + 0.5) * box.height) / 8 };
}

/** Slides one finger, as a real touch that the browser may turn into scrolling. */
async function slide(touch: CDPSession, from: { x: number; y: number }, to: { x: number; y: number }) {
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let i = 1; i <= 8; i++) {
    const point = { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

test('lists games as cards, tucks filters away, and changes player from the name', async ({ page }) => {
  await page.route('https://api.chess.com/**', (route) => {
    const url = route.request().url();
    if (url === `${base}archives`) {
      return route.fulfill({ headers, json: { archives: [`${base}2026/11`, `${base}2026/12`] } });
    }
    if (url === `${base}2026/12`) return route.fulfill({ headers, body: MONTH });
    if (url === `${base}2026/11`) return route.fulfill({ headers, json: { games: [] } });
    return route.fulfill({ status: 404, headers });
  });
  await page.goto('/');
  const username = page.getByLabel('Chess.com username');
  await username.fill(player);
  await page.getByRole('button', { name: 'Load games' }).tap();
  const cards = page.getByRole('list', { name: 'Recent games' }).getByRole('listitem');
  await expect(cards).toHaveCount(2);
  await expect(username).toHaveCount(0);
  await fits(page);
  const button = cards.first().getByRole('button', { name: /^Review game/ });
  expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(40);

  const speed = page.getByLabel('Time class');
  await expect(speed).toBeHidden();
  await page.getByRole('button', { name: 'More filters' }).tap();
  await speed.selectOption('bullet');
  await expect(cards).toHaveCount(0);
  await page.getByRole('button', { name: 'Fewer filters' }).tap();
  // A hidden filter still says it is on.
  await page.getByRole('button', { name: 'More filters · 1 on' }).tap();
  await speed.selectOption('');
  await fits(page);

  await page.getByText('titiloumpaloumpa').tap();
  await expect(page.getByRole('heading', { name: 'vs. titiloumpaloumpa' })).toBeVisible();
  await fits(page);

  // A tap on the name works from any screen. A name that fails leaves the box open to fix it.
  await page.getByRole('button', { name: player }).tap();
  await username.fill('someone-else');
  await page.getByRole('button', { name: 'Load games' }).tap();
  await expect(page.getByRole('status')).toHaveText(/not found/);
  await expect(username).toBeVisible();
  await username.fill(player);
  await page.getByRole('button', { name: 'Load games' }).tap();
  await expect(cards).toHaveCount(2);
  await expect(username).toHaveCount(0);
});

test('fits the board and its buttons above the tabs, and replays by tapping', async ({ page }) => {
  await review(page);
  await fits(page);
  const bar = (await tabs(page).boundingBox())!;
  expect(bar.y + bar.height).toBe(664);
  const next = page.getByRole('button', { name: 'Next move' });
  const button = (await next.boundingBox())!;
  expect(button.y + button.height).toBeLessThanOrEqual(bar.y);
  expect((await page.locator('cg-board').boundingBox())!.width).toBeGreaterThanOrEqual(360);

  await next.tap();
  await expect(page.getByRole('status')).toHaveText(/Analyzed|Checking|Review complete/);
  expect(await next.boundingBox()).toEqual(button);
  await next.tap();
  await expect(title(page)).toHaveText('1... e5');
  await page.getByRole('button', { name: 'Previous move' }).tap();
  await expect(title(page)).toHaveText('1. e4');
  await expect(page.getByRole('status')).toHaveText('Review complete', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Next turning point' }).tap();
  await expect(title(page)).toHaveText('3... Nf6');
  // The tabs sit right below the buttons, then the chosen panel, the chart and the moves.
  const top = async (part: Locator) => (await part.boundingBox())!.y;
  const [turn, tablist, card, chart, list] = [
    await top(page.getByRole('button', { name: 'Next turning point' })),
    await top(page.getByRole('tablist')),
    await top(page.getByRole('region', { name: 'Move review' })),
    await top(page.locator('.plot')),
    await top(page.getByRole('table', { name: /^Move list/ })),
  ];
  expect([tablist, turn, list, card, chart].sort((a, b) => a - b)).toEqual([turn, tablist, card, chart, list]);
  await page.getByRole('tab', { name: 'Summary' }).tap();
  await expect(page.getByRole('row', { name: /^Accuracy/ })).toBeVisible();
  await fits(page);
  await page.getByRole('listitem').getByRole('button', { name: /Nf6/ }).tap();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  await expect(title(page)).toHaveText('3... Nf6');
  await page.getByRole('button', { name: 'Before move' }).tap();
  await expect(page.getByRole('button', { name: 'After move' })).toBeVisible();

  // Each tab takes half the width. Opening the game again continues its review.
  await expect(tabs(page).getByRole('button')).toHaveText(['Library', 'Puzzles']);
  const widths = await tabs(page).getByRole('button').evaluateAll((all) => all.map((tab) => tab.clientWidth));
  expect(widths).toEqual([195, 195]);
  await tabs(page).getByRole('button', { name: 'Library' }).tap();
  await paste(page);
  await expect(title(page)).toHaveText('3... Nf6');
  await expect(page.getByRole('status')).toHaveText('Review complete');
  await tabs(page).getByRole('button', { name: 'Library' }).tap();
  await paste(page, 'Ben');
  await expect(page.getByRole('button', { name: 'Start review' })).toBeVisible();
});

test('moves a piece by dragging or tapping, and scrolls from an empty square', async ({ page, context }) => {
  await review(page);
  const touch = await context.newCDPSession(page);
  const scrolled = () => page.evaluate(() => scrollY);

  await slide(touch, await at(page, 'e2'), await at(page, 'e4'));
  await expect(page.getByText('From ply 0 · 1. e4')).toBeVisible();
  expect(await scrolled()).toBe(0);
  for (const square of ['g8', 'f6']) {
    const { x, y } = await at(page, square);
    await page.touchscreen.tap(x, y);
  }
  await expect(page.getByText('From ply 0 · 1. e4 Nf6')).toBeVisible();
  await page.getByRole('button', { name: 'Return to game' }).tap();
  await expect(title(page)).toHaveText('Starting position');

  await page.evaluate(() => scrollTo(0, 0));
  await slide(touch, await at(page, 'd3'), await at(page, 'd6'));
  await expect.poll(scrolled).toBeGreaterThan(50);
  await expect(title(page)).toHaveText('Starting position');
});

test('fits a puzzle and solves it by tapping', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) =>
    route.fulfill({
      headers,
      json: {
        puzzle: { id: 'a', fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1', solution: ['e1e8'], rating: 1500, themes: [] },
      },
    }),
  );
  await page.goto('/');
  await tabs(page).getByRole('button', { name: 'Puzzles' }).tap();
  await expect(page.getByText('White to move')).toBeVisible();
  await fits(page);
  await expect(page.getByRole('button', { name: 'Next puzzle' })).toHaveText('Next', { useInnerText: true });
  await expect(page.getByText('Move a piece on the board')).toBeHidden();
  for (const name of ['Next puzzle', 'Hint', 'Show solution', 'Retry']) {
    expect((await page.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(40);
  }
  // The slimmer switch still takes a tap just above its buttons.
  const random = (await page.getByRole('button', { name: 'Random' }).boundingBox())!;
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.textContent, [random.x + 4, random.y - 3]);
  expect(hit).toBe('Random');
  await page.getByRole('button', { name: 'Hint' }).tap();
  await expect(page.getByRole('status')).toHaveText('Hint: move the rook on e1.');
  // Reaching the hint may have scrolled the board's top row under the header.
  await page.evaluate(() => scrollTo(0, 0));
  const missed = page.locator('cg-board square.missed:visible');
  for (const square of ['e1', 'e7']) {
    const { x, y } = await at(page, square);
    await page.touchscreen.tap(x, y);
  }
  await expect(missed).toHaveCount(1);
  await expect(missed).toHaveCount(0);
  for (const square of ['e1', 'e8']) {
    const { x, y } = await at(page, square);
    await page.touchscreen.tap(x, y);
  }
  await expect(page.getByRole('heading', { name: 'Solved!' })).toBeVisible();
});
