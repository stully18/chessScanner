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

/** Opens a pasted game on its summary. */
async function load(page: Page, pgn: string, side?: string) {
  await page.goto('/');
  await paste(page, pgn, side);
}
/** Imports a game from the library, without loading the page again. */
async function paste(page: Page, pgn: string, side = 'Ben') {
  await page.getByRole('button', { name: 'Import PGN' }).click();
  await page.getByLabel('Or paste a PGN').fill(pgn);
  await page.getByRole('radio', { name: side }).check();
  await page.getByRole('button', { name: 'Review game' }).click();
}
async function open(page: Page, pgn: string, side?: string) {
  await load(page, pgn, side);
  await page.getByRole('button', { name: 'Start review' }).click();
}
const overview = (page: Page) => page.getByRole('region', { name: 'Game summary' });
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

test('sums up the game first, and leads to its moves', async ({ page }) => {
  await load(page, GAME);
  const card = overview(page);
  await expect(card.getByRole('progressbar')).toBeVisible();
  await expect(title(page)).toHaveCount(0);
  await expect(card.getByRole('table')).toHaveCount(0);
  await complete(page);
  await expect(card.getByRole('progressbar')).toHaveCount(0);
  const figures = card.getByRole('row', { name: /^Accuracy/ }).getByRole('cell');
  await expect(figures).toHaveText([/^\d+%$/, /^\d+%$/]);
  const texts = await figures.allTextContents();
  const [white, black] = texts.map((text) => parseInt(text));
  expect(white).toBeGreaterThan(black);
  await expect(card.getByRole('rowheader', { name: 'Blunder' })).toBeVisible();
  await expect(card.getByRole('rowheader', { name: 'Missed mate' })).toHaveCount(0);

  // A key moment leads to its move, and the summary comes back without moving the board.
  await card.getByRole('listitem').getByRole('button', { name: /3\.\.\. Nf6/ }).click();
  await expect(title(page)).toHaveText('3... Nf6');
  await expect(card).toHaveCount(0);
  await page.getByRole('tab', { name: 'Game summary' }).click();
  await expect(page.locator('.grade-icon')).toHaveText('??');
  await expect(card.getByRole('button', { name: 'Back to moves' })).toBeVisible();

  // A count lists its moves.
  const count = card.getByRole('button', { name: 'Allows mate, Black: 1' });
  await count.click();
  await expect(count).toHaveAttribute('aria-expanded', 'true');
  await card.getByRole('button', { name: '3... Nf6', exact: true }).click();
  await expect(title(page)).toHaveText('3... Nf6');

  // A reopened review keeps its result, and any step leaves the summary.
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Library' }).last().click();
  await paste(page, GAME);
  await expect(figures).toHaveText(texts);
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('1. e4');
});

test('switches the review tabs from the keyboard without stepping the game', async ({ page }) => {
  await load(page, GAME);
  const summary = page.getByRole('tab', { name: 'Game summary' });
  const moves = page.getByRole('tab', { name: 'Move-by-move' });
  const panel = page.getByRole('tabpanel');
  await expect(page.getByRole('tablist').getByRole('tab')).toHaveCount(2);
  await expect(panel).toHaveAccessibleName('Game summary');
  await summary.focus();
  await page.keyboard.press('ArrowRight');
  await expect(moves).toBeFocused();
  await expect(moves).toHaveAttribute('aria-selected', 'true');
  await expect(summary).toHaveAttribute('aria-selected', 'false');
  await expect(panel).toHaveAccessibleName('Move-by-move');
  await expect(title(page)).toHaveText('Starting position');
  await page.keyboard.press('ArrowLeft');
  await expect(summary).toBeFocused();
  await expect(overview(page)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('Starting position');

  // Away from the tabs the arrows step again, also after a tab was clicked.
  await moves.blur();
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('1. e4');
  await summary.click();
  await expect(overview(page)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('1... e5');

  // End selects the moves while the Summary tab keeps the focus. The next arrow still goes to the other tab.
  await summary.click();
  await summary.focus();
  await page.keyboard.press('End');
  await expect(moves).toHaveAttribute('aria-selected', 'true');
  await expect(summary).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(moves).toBeFocused();
  await expect(moves).toHaveAttribute('aria-selected', 'true');
});

test('keeps an early start on its move when the summary is ready', async ({ page }) => {
  await load(page, GAME);
  const plot = (await page.locator('.plot').boundingBox())!;
  await page.mouse.click(plot.x + plot.width - 9, plot.y + 20);
  await expect(title(page)).toHaveText('4. Qxf7#');
  await complete(page);
  await expect(title(page)).toHaveText('4. Qxf7#');
  await expect(overview(page)).toHaveCount(0);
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
  for (const label of ['Engine', 'Depth', 'Line', 'White wins / draws / losses', 'Played']) {
    await expect(page.getByRole('term').filter({ hasText: new RegExp(`^${label}$`) })).toBeVisible();
  }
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
  await page.getByRole('tab', { name: 'Game summary' }).click();
  await expect(overview(page)).toContainText('Accuracy is unavailable');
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
  await page.getByRole('button', { name: 'Start review' }).click();
  await expect(page.getByText('0 / 2 plies')).toBeVisible();
});

test('marks opening moves as Book and names the opening', async ({ page }) => {
  await open(page, '1. e4 c5 2. Nf3 d6 3. a3 h5 *', 'White');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('Sicilian Defense', { exact: true })).toBeVisible();
  await expect(page.getByText('played c5, a known opening move.')).toBeVisible();
  await complete(page);
  await expect(page.getByRole('button', { name: '1... c5 Book' })).toBeVisible();
  await expect(page.locator('.grade-icon path')).toHaveCount(1);
  await expect(page.locator('.cg-shapes line')).toHaveCount(0);
  await expect(page.getByText('Best:')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('book.png') });
  await page.getByRole('tab', { name: 'Game summary' }).click();
  await overview(page).getByRole('button', { name: /^Book, White: \d/ }).click();
  await overview(page).getByRole('button', { name: '1. e4', exact: true }).click();
  await expect(title(page)).toHaveText('1. e4');
  // The name stays after the book ends, and the engine grades the rest.
  await page.keyboard.press('End');
  await expect(page.getByText(/^Sicilian Defense/)).toBeVisible();
  await expect(page.getByRole('button', { name: /^3\.\.\. h5 (?!Book)/ })).toBeVisible();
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

test('continues a review when its game is opened again', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) => route.abort());
  await page.goto('/');
  const tabs = page.getByRole('navigation', { name: 'Screens' });
  const library = tabs.getByRole('button', { name: 'Library' });
  await expect(tabs.getByRole('button')).toHaveText(['Library', 'Puzzles']);
  await open(page, GAME);
  await expect(library).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ArrowRight');
  await drag(page, 'g8', 'f6', 'black');
  await tabs.getByRole('button', { name: 'Puzzles' }).click();
  await expect(page.getByRole('heading', { name: 'Training Puzzles' })).toBeVisible();
  // The review's shortcuts are off while it is away.
  await page.keyboard.press('End');

  await library.click();
  await paste(page, GAME);
  await expect(title(page)).toHaveText('Variation');
  await expect(page.getByText('From ply 1 · 1... Nf6')).toBeVisible();
  await complete(page);
  await page.getByRole('button', { name: 'Return to game' }).click();
  await expect(title(page)).toHaveText('1. e4');
  await library.click();
  await paste(page, GAME);
  await expect(title(page)).toHaveText('1. e4');
  await complete(page);

  // The other side of the same game is a review of its own.
  await library.click();
  await paste(page, GAME, 'Ann');
  await page.getByRole('button', { name: 'Start review' }).click();
  await expect(title(page)).toHaveText('Starting position');
  await expect(page.locator('.squares .cg-wrap')).toHaveClass(/orientation-white/);
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Import PGN' })).toBeVisible();
  errors.length = 0;
});

declare global {
  interface Window {
    seen: { at: number; pieces: string }[];
  }
}
/** Notes every arrangement of pieces the board goes through from now on, starting with the current one. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const seen: Window['seen'] = (window.seen = []);
    const look = () => {
      const pieces = [...document.querySelectorAll<HTMLElement & { cgKey: string; cgPiece: string }>('cg-board piece')]
        .filter((piece) => !piece.classList.contains('fading'))
        .map(({ cgKey, cgPiece }) => `${cgKey} ${cgPiece}`)
        .sort()
        .join();
      if (seen.at(-1)?.pieces !== pieces) seen.push({ at: performance.now(), pieces });
      if (window.seen === seen) requestAnimationFrame(look);
    };
    look();
  });
const seen = (page: Page) => page.evaluate(() => window.seen.map(({ pieces }) => pieces));

/** Steps through the game from the start and returns every position. */
async function positions(page: Page, moves: number) {
  await watch(page);
  for (let i = 1; i <= moves; i++) {
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await seen(page)).length).toBe(i + 1);
  }
  return seen(page);
}

test('plays the moves on the way when jumping', async ({ page }) => {
  await open(page, GAME);
  const all = await positions(page, 7);
  await complete(page);
  const lines = page.locator('.cg-shapes line');

  await watch(page);
  await page.keyboard.press('Home');
  // The rest of the review is there at once.
  await expect(title(page)).toHaveText('Starting position');
  await expect.poll(() => seen(page)).toEqual([...all].reverse());

  // The arrows wait for the board to arrive.
  await watch(page);
  await page.keyboard.press('Control+ArrowRight');
  await expect(title(page)).toHaveText('3... Nf6');
  await expect(lines).toHaveCount(0);
  await expect.poll(() => seen(page)).toEqual(all.slice(0, 7));
  await expect(lines).toHaveCount(2);

  await watch(page);
  const plot = (await page.locator('.plot').boundingBox())!;
  await page.mouse.click(plot.x + 9, plot.y + 20);
  await expect.poll(() => seen(page)).toEqual(all.slice(0, 7).reverse());

  // A jump out of a variation starts where it left the game.
  await expect(async () => {
    // The board takes no moves until the jump has played.
    await drag(page, 'a2', 'a3', 'black');
    await expect(title(page)).toHaveText('Variation', { timeout: 200 });
  }).toPass();
  await watch(page);
  await page.getByRole('button', { name: /^2\. Qh5/ }).click();
  await expect.poll(async () => (await seen(page)).slice(1)).toEqual(all.slice(0, 4));
});

test('lets another move interrupt a jump', async ({ page }) => {
  await open(page, GAME);
  const all = await positions(page, 7);
  // Turns around from wherever the board is.
  await watch(page);
  await page.keyboard.press('Home');
  await expect.poll(async () => (await seen(page)).length).toBeGreaterThan(2);
  await page.keyboard.press('End');
  await expect(title(page)).toHaveText('4. Qxf7#');
  await expect.poll(async () => (await seen(page)).at(-1)).toBe(all[7]);
  const order = (await seen(page)).map((pieces) => all.indexOf(pieces));
  order.slice(1).forEach((ply, i) => expect(Math.abs(ply - order[i])).toBe(1));

  // A single step goes straight to the move next to the destination.
  await watch(page);
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(title(page)).toHaveText('1. e4');
  await page.waitForTimeout(1200);
  expect((await seen(page)).at(-1)).toBe(all[1]);
  expect((await seen(page)).length).toBeLessThan(7);

  // Leaving in the middle is safe.
  await page.keyboard.press('End');
  await page.getByRole('button', { name: 'Back to Library' }).click();
  await expect(page.locator('cg-board')).toHaveCount(0);
});

test('takes about two seconds through a long game, and no time with reduced motion', async ({ page }) => {
  const { games } = JSON.parse(readFileSync(new URL('../../tests/month.json', import.meta.url), 'utf8'));
  const { pgn, white } = games[1];
  await open(page, pgn, white.username);
  await expect(title(page)).toHaveText('Starting position');
  await watch(page);
  const pressed = await page.evaluate(() => performance.now());
  await page.keyboard.press('End');
  await expect(page.getByText('149 / 149 plies')).toBeVisible();
  await page.waitForTimeout(3500);
  const moves = await page.evaluate(() => window.seen);
  // Some of the 149 may fall between two frames.
  expect(moves.length).toBeGreaterThan(30);
  expect(moves.at(-1)!.at - pressed).toBeGreaterThan(1500);
  expect(moves.at(-1)!.at - pressed).toBeLessThan(3000);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await watch(page);
  await page.keyboard.press('Home');
  await page.waitForTimeout(500);
  expect(await seen(page)).toEqual([moves.at(-1)!.pieces, moves[0].pieces]);
});
