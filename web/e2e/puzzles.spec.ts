import { expect, type Page, test } from '@playwright/test';

const headers = { 'access-control-allow-origin': '*' };
const puzzle = (fen: string, solution: string[]) => ({ headers, json: { puzzle: { fen, solution, rating: 1500 } } });
const BACK_RANK = puzzle('r5k1/5ppp/8/8/8/8/4QPPP/4R1K1 w - - 0 1', ['e2e8', 'a8e8', 'e1e8']);
const PROMOTION = puzzle('k7/8/8/8/8/8/7p/K7 b - - 0 1', ['h2h1n']);

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Training Puzzles' }).click();
}
const turn = (page: Page) => page.getByRole('heading', { level: 2 });
const status = (page: Page) => page.getByRole('status');
const daily = (page: Page) => page.getByRole('button', { name: 'Play daily puzzle' });

/** Clicks one square and then another, from White's or Black's side. */
async function move(page: Page, from: string, to: string, bottom: 'white' | 'black' = 'white') {
  const box = (await page.locator('cg-board').boundingBox())!;
  for (const square of [from, to]) {
    let x = square.charCodeAt(0) - 97;
    let y = 8 - Number(square[1]);
    if (bottom === 'black') [x, y] = [7 - x, 7 - y];
    await page.mouse.click(box.x + ((x + 0.5) * box.width) / 8, box.y + ((y + 0.5) * box.height) / 8);
  }
}

/** Where a piece is drawn, in squares from the top left. */
async function squareOf(page: Page, piece: string) {
  const board = (await page.locator('cg-board').boundingBox())!;
  const box = (await page.locator(`cg-board piece.${piece}`).boundingBox())!;
  return [Math.round(((box.x - board.x) * 8) / board.width), Math.round(((box.y - board.y) * 8) / board.height)];
}

test('solves a puzzle, after a wrong move that snaps back', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) => route.fulfill(BACK_RANK));
  await open(page);
  await daily(page).click();
  await expect(status(page)).toHaveText('Daily puzzle · Rating 1500');
  await expect(turn(page)).toHaveText('White to move');

  await move(page, 'e2', 'e7');
  await expect(status(page)).toHaveText('Incorrect move. Try again.');
  await expect.poll(() => squareOf(page, 'white.queen')).toEqual([4, 6]);

  await move(page, 'e2', 'e8');
  await expect(status(page)).toHaveText('Daily puzzle · Rating 1500 · Correct. Find the next move.');
  await expect.poll(() => squareOf(page, 'black.rook')).toEqual([4, 0]);
  await move(page, 'e1', 'e8');
  await expect(status(page)).toHaveText('Daily puzzle · Rating 1500 · Solved!');
  await expect(turn(page)).toHaveText('Solved! You played White.');
});

test('seats Black at the bottom and takes only the right promotion', async ({ page }) => {
  const asked: string[] = [];
  await page.route('https://lichess.org/**', (route) => {
    asked.push(route.request().url());
    return route.fulfill(PROMOTION);
  });
  await open(page);
  await page.getByLabel('Random puzzle difficulty').selectOption('Easiest');
  await page.getByRole('button', { name: 'Play random puzzle' }).click();
  await expect(turn(page)).toHaveText('Black to move');
  expect(asked).toEqual(['https://lichess.org/api/puzzle/next?difficulty=easiest']);
  await expect(page.locator('.squares .cg-wrap')).toHaveClass(/orientation-black/);

  await move(page, 'h2', 'h1', 'black');
  await page.getByRole('button', { name: 'queen' }).click();
  await expect(status(page)).toHaveText('Incorrect move. Try again.');
  await expect(page.getByRole('dialog', { name: 'Promote to' })).toHaveCount(0);
  await expect(page.locator('cg-board piece.black.pawn')).toHaveCount(1);
  await move(page, 'h2', 'h1', 'black');
  await page.getByRole('button', { name: 'knight' }).click();
  await expect(turn(page)).toHaveText('Solved! You played Black.');
});

test('keeps the puzzle through a bad response, and stops asking when limited', async ({ page }) => {
  let requests = 0;
  const replies = [BACK_RANK, { headers, json: { puzzle: {} } }, { headers, status: 429 }];
  await page.route('https://lichess.org/**', (route) => route.fulfill(replies[requests++]));
  await open(page);
  await daily(page).click();
  await expect(turn(page)).toHaveText('White to move');
  await daily(page).click();
  await expect(status(page)).toHaveText('Could not load a puzzle from Lichess. Try again.');
  await expect(page.locator('cg-board piece')).not.toHaveCount(0);
  const limited = 'Lichess is limiting requests. Try again in a minute.';
  await daily(page).click();
  await expect(status(page)).toHaveText(limited);
  await daily(page).click();
  await expect(status(page)).toHaveText(limited);
  expect(requests).toBe(3);
});

test('disables the buttons while loading and ignores a reply after leaving', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('https://lichess.org/**', async (route) => {
    await held;
    await route.fulfill(BACK_RANK).catch(() => {});
  });
  await open(page);
  await daily(page).click();
  await expect(daily(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Play random puzzle' })).toBeDisabled();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Import PGN' })).toBeVisible();
  release();
  await page.getByRole('button', { name: 'Training Puzzles' }).click();
  await expect(status(page)).toHaveText(/^Play today’s puzzle/);
  await expect(page.locator('cg-board')).toHaveCount(0);
});
