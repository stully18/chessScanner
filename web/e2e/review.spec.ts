import { readFileSync } from 'node:fs';

import { expect, type Page, test } from '@playwright/test';

const GAME = '[White "Ann"]\n[Black "Ben"]\n[Result "1-0"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7# 1-0';

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page, pgn: string, side = 'Ben') {
  await page.goto('/');
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.getByLabel('Or paste a PGN').fill(pgn);
  await page.getByRole('radio', { name: side }).check();
  await page.getByRole('button', { name: 'Review game' }).click();
}
const title = (page: Page) => page.getByRole('region', { name: 'Move review' }).getByRole('heading');
const complete = (page: Page) => expect(page.getByRole('status')).toHaveText('Review complete', { timeout: 60_000 });

/** Clicks one square and then another, from White's or Black's side. */
async function drag(page: Page, from: string, to: string, bottom: 'white' | 'black') {
  const box = (await page.locator('cg-board').boundingBox())!;
  const point = (square: string) => {
    let x = square.charCodeAt(0) - 97;
    let y = 8 - Number(square[1]);
    if (bottom === 'black') [x, y] = [7 - x, 7 - y];
    return [box.x + ((x + 0.5) * box.width) / 8, box.y + ((y + 0.5) * box.height) / 8] as const;
  };
  await page.mouse.move(...point(from));
  await page.mouse.down();
  await page.mouse.move(...point(to), { steps: 4 });
  await page.mouse.up();
}

test('replays, grades and compares a game', async ({ page }, info) => {
  await open(page, GAME);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(info.project.name === 'threaded');
  await expect(title(page)).toHaveText('Starting position');
  const wrap = page.locator('.squares .cg-wrap');
  await expect(wrap).toHaveClass(/orientation-black/);

  for (const move of ['1. e4', '1... e5', '2. Qh5']) {
    await page.keyboard.press('ArrowRight');
    await expect(title(page)).toHaveText(move);
  }
  await page.keyboard.press('f');
  await expect(wrap).toHaveClass(/orientation-white/);
  await page.keyboard.press('f');
  await page.keyboard.press('End');
  await expect(title(page)).toHaveText('4. Qxf7#');
  await page.keyboard.press('Home');
  await expect(title(page)).toHaveText('Starting position');

  // Analysis must not move the reader away from the position they picked.
  await page.getByRole('button', { name: '3... Nf6' }).click();
  await complete(page);
  await expect(title(page)).toHaveText('3... Nf6');
  await expect(page.getByRole('button', { name: /3\.\.\. Nf6 Allows mate · verified/ })).toBeVisible();

  await page.keyboard.press('Home');
  await page.getByRole('button', { name: /Largest verified swing/ }).click();
  await expect(title(page)).toHaveText('3... Nf6');
  await page.keyboard.press('Home');
  await page.keyboard.press('Control+ArrowRight');
  await expect(title(page)).toHaveText('3... Nf6');

  // The better move and the grade show without pressing anything.
  const lines = page.locator('.cg-shapes line');
  const icon = page.locator('.grade-icon');
  await expect(lines).toHaveCount(2);
  await expect(icon).toHaveText('??');
  await expect(icon).toHaveAttribute('opacity', '1');
  await expect(page.locator('square.best-from:visible')).toHaveCount(1);

  await expect(page.getByText('This allows Qxf7, which is checkmate.')).toBeVisible();
  await page.getByRole('button', { name: 'Show why' }).click();
  await expect(page.getByText('From ply 6 · 4. Qxf7#')).toBeVisible();
  await page.getByRole('button', { name: 'Return to game' }).click();
  // A line plays by itself until the reader moves on.
  await page.getByRole('button', { name: 'Show better line' }).click();
  await expect(page.getByText(/From ply 5 · 3\.\.\. \S+ 4\. \S+/)).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(1200);
  await expect(title(page)).toHaveText('3. Bc4');
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('3... Nf6');

  await page.keyboard.press('b');
  await expect(page.getByRole('button', { name: /After move/ })).toBeVisible();
  await expect(lines).toHaveCount(2);
  await expect(icon).toHaveCount(0);
  await page.keyboard.press('b');
  await expect(icon).toHaveCount(1);

  const plot = (await page.locator('.plot').boundingBox())!;
  await page.mouse.click(plot.x + plot.width - 9, plot.y + 20);
  await expect(title(page)).toHaveText('4. Qxf7#');
  // The best move was played, so there is nothing better to point at.
  await expect(lines).toHaveCount(0);
  await expect(page.locator('square.best-from:visible')).toHaveCount(0);
  await expect(icon).toHaveCount(1);

  // A variation starts clean.
  await page.getByRole('button', { name: /3\.\.\. Nf6 Allows mate/ }).click();
  await expect(lines).toHaveCount(2);
  await drag(page, 'd2', 'd3', 'black');
  await expect(title(page)).toHaveText('Variation');
  await expect(lines).toHaveCount(0);
  await expect(icon).toHaveCount(0);
});

test('enters and leaves variations while analysis runs', async ({ page }) => {
  await open(page, GAME);
  await page.keyboard.press('ArrowRight');
  await drag(page, 'g8', 'f6', 'black');
  await expect(title(page)).toHaveText('Variation');
  await expect(page.getByText('From ply 1 · 1... Nf6')).toBeVisible();
  await expect(page.locator('.score')).toHaveText(/^[+−]\d/);
  await drag(page, 'e4', 'e5', 'black');
  await expect(page.getByText('From ply 1 · 1... Nf6 2. e5')).toBeVisible();
  await page.getByRole('button', { name: 'Return to game' }).click();
  await expect(title(page)).toHaveText('1. e4');
  await complete(page);
  await page.getByRole('button', { name: 'Engine details' }).click();
  await page.getByRole('button', { name: 'Explore engine line' }).click();
  await expect(title(page)).toHaveText('Variation');
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('1... e5');
});

test('promotes, and can cancel a promotion', async ({ page }) => {
  await open(page, '[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n1. Kb2 *', 'White');
  await drag(page, 'a7', 'a8', 'white');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(title(page)).toHaveText('Starting position');
  await drag(page, 'a7', 'a8', 'white');
  await page.getByRole('button', { name: 'knight' }).click();
  await expect(page.getByText('From ply 0 · 1. a8=N')).toBeVisible();
});

test('keeps replay and export working without an engine', async ({ page }) => {
  await page.route('**/engine/**', (route) => route.abort());
  await open(page, GAME);
  await expect(page.getByRole('status')).toHaveText(/Analysis unavailable/, { timeout: 60_000 });
  await page.keyboard.press('End');
  await expect(title(page)).toHaveText('4. Qxf7#');
  const saving = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export PGN' }).click();
  expect(readFileSync(await (await saving).path(), 'utf8')).toContain('4. Qxf7# 1-0');
  errors.length = 0;
});

test('explains a bad PGN and can switch games mid-analysis', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.getByLabel('Or paste a PGN').fill('1. e5 *');
  await expect(page.getByRole('alert')).toHaveText(/Illegal move e5/);
  await open(page, GAME);
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Library' }).last().click();
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.getByLabel('Or paste a PGN').fill('1. d4 d5 *');
  await page.getByRole('button', { name: 'Review game' }).click();
  await complete(page);
  await expect(page.getByText('0 / 2 plies')).toBeVisible();
});

test('celebrates a sound sacrifice', async ({ page }) => {
  await open(page, '[FEN "r4r1k/6pp/7N/q7/2Q5/8/6PP/6K1 w - - 0 1"]\n\n1. Qg8+ Rxg8 2. Nf7# *', 'White');
  await complete(page);
  await page.keyboard.press('Control+ArrowRight');
  await expect(title(page)).toHaveText('1. Qg8+');
  await expect(page.getByRole('button', { name: /Qg8\+ Brilliant · verified/ })).toBeVisible();
  await expect(page.locator('.grade-icon')).toHaveText('!!');
  await expect(page.getByText('This gives up the queen on g8 to force mate in 2: 1... Rxg8 2. Nf7#.')).toBeVisible();
  await expect(page.locator('.cg-shapes line')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('brilliant.png') });
});

test('returns to the open game from its tab, and finishes analyzing it', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) => route.abort());
  await page.goto('/');
  const tabs = page.getByRole('navigation', { name: 'Screens' });
  const reviewer = tabs.getByRole('button', { name: 'Reviewer' });
  await expect(reviewer).toBeDisabled();
  await open(page, GAME);
  await expect(reviewer).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ArrowRight');
  await drag(page, 'g8', 'f6', 'black');
  await tabs.getByRole('button', { name: 'Puzzles' }).click();
  await expect(page.getByRole('heading', { name: 'Training Puzzles' })).toBeVisible();
  // The review's shortcuts are off while it is away.
  await page.keyboard.press('End');

  await reviewer.click();
  await expect(title(page)).toHaveText('Variation');
  await expect(page.getByText('From ply 1 · 1... Nf6')).toBeVisible();
  await complete(page);
  await page.getByRole('button', { name: 'Return to game' }).click();
  await expect(title(page)).toHaveText('1. e4');
  await tabs.getByRole('button', { name: 'Library' }).click();
  await reviewer.click();
  await complete(page);
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Import PGN' })).toBeVisible();
  errors.length = 0;
});
