import { expect, type Page, test } from '@playwright/test';

const headers = { 'access-control-allow-origin': '*' };
const puzzle = (fen: string, solution: string[], themes: string[] = []) => ({
  headers,
  json: { puzzle: { id: fen.slice(0, 5), fen, solution, rating: 1500, themes } },
});
const BACK_RANK = puzzle('r5k1/5ppp/8/8/8/8/4QPPP/4R1K1 w - - 0 1', ['e2e8', 'a8e8', 'e1e8'], ['short', 'backRankMate']);
const PROMOTION = puzzle('k7/8/8/8/8/8/7p/K7 b - - 0 1', ['h2h1n']);

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Puzzles' }).click();
}
const turn = (page: Page) => page.getByRole('region', { name: 'Puzzle board' }).getByRole('heading');
const card = (page: Page) => page.getByRole('region', { name: 'Puzzle', exact: true });
const title = (page: Page) => card(page).getByRole('heading');
const status = (page: Page) => page.getByRole('status');
const daily = (page: Page) => page.getByRole('button', { name: 'Daily' });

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

/** Where a piece or highlight is drawn, in squares from the top left. */
async function squareOf(page: Page, name: string, tag = 'piece') {
  const board = (await page.locator('cg-board').boundingBox())!;
  const box = (await page.locator(`cg-board ${tag}.${name}:visible`).boundingBox())!;
  // Adding 0 turns -0 into 0, which a piece at the edge gives while it shakes.
  return [Math.round(((box.x - board.x) * 8) / board.width) + 0, Math.round(((box.y - board.y) * 8) / board.height) + 0];
}

const missed = (page: Page) => page.locator('cg-board square.missed:visible');

/** Makes a wrong move and waits until the board accepts another. */
async function miss(page: Page, act: () => Promise<void>) {
  // The status can change a frame before the square is drawn, so watch every frame from the start.
  const marked = page.waitForFunction(() =>
    [...document.querySelectorAll('cg-board square.missed')].some((square) =>
      square.checkVisibility({ visibilityProperty: true }),
    ),
  );
  await act();
  await marked;
  await expect(status(page)).toHaveText('Incorrect move. Try again.');
  await expect(missed(page)).toHaveCount(0);
}

test('solves a puzzle, after a wrong move that goes back', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) => route.fulfill(BACK_RANK));
  await open(page);
  // The daily puzzle loads by itself.
  await expect(turn(page)).toHaveText('White to move');
  await expect(page.getByText('Rating 1500')).toBeVisible();
  await expect(page.getByText('Daily puzzle')).toBeVisible();

  await miss(page, () => move(page, 'e2', 'e7'));
  await expect.poll(() => squareOf(page, 'white.queen')).toEqual([4, 6]);

  await move(page, 'e2', 'e8');
  await expect(status(page)).toHaveText('Correct. Find the next move.');
  await expect.poll(() => squareOf(page, 'black.rook')).toEqual([4, 0]);
  await move(page, 'e1', 'e8');
  await expect(title(page)).toHaveText('Solved!');
  await expect(turn(page)).toHaveText('You played White');
});

const MISS = puzzle('6k1/5ppp/8/8/8/8/p3QPPP/4R1K1 w - - 0 1', ['e2e8']);
const cross = (page: Page) => page.locator('.miss-icon');
/** Whether the script-driven shake is running on a piece. */
const shaking = (page: Page) =>
  page.evaluate(() => document.getAnimations().some(({ effect }) => (effect as KeyframeEffect).target?.localName === 'piece'));

test('holds a correct move, then slides the reply in', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) => route.fulfill(BACK_RANK));
  await open(page);
  await expect(turn(page)).toHaveText('White to move');
  // Notes where the queen and the replying rook are on every frame.
  await page.evaluate(() => {
    const frames: { at: number; queen: boolean; rook: number }[] = [];
    Object.assign(window, { frames });
    const board = document.querySelector('cg-board')!;
    const look = () => {
      const { left, width } = board.getBoundingClientRect();
      const rook = board.querySelector('piece.black.rook')!.getBoundingClientRect().left;
      const queen = [...board.querySelectorAll('piece.white.queen:not(.fading)')].some(
        (piece) => (piece as HTMLElement & { cgKey: string }).cgKey === 'e8',
      );
      frames.push({ at: performance.now(), queen, rook: ((rook - left) * 8) / width });
      requestAnimationFrame(look);
    };
    look();
  });
  await move(page, 'e2', 'e8');
  await expect(status(page)).toHaveText('Correct!');
  await expect(page.getByRole('button', { name: 'Hint' })).toBeDisabled();
  // The board waits for the reply.
  await move(page, 'e1', 'e5');
  await expect(status(page)).toHaveText('Correct. Find the next move.');
  await expect(page.getByRole('button', { name: 'Hint' })).toBeEnabled();
  await expect.poll(() => squareOf(page, 'black.rook')).toEqual([4, 0]);
  await page.waitForTimeout(300);

  const frames = await page.evaluate(
    () => (window as unknown as { frames: { at: number; queen: boolean; rook: number }[] }).frames,
  );
  const landed = frames.find(({ queen }) => queen)!.at;
  const left = frames.find(({ rook }) => rook > 0.02)!.at;
  const arrived = frames.find(({ rook }) => rook > 3.98)!.at;
  expect(left - landed).toBeGreaterThan(400);
  expect(arrived - left).toBeGreaterThan(100);
  expect(frames.some(({ rook }) => rook > 1 && rook < 3)).toBe(true);
  await move(page, 'e1', 'e8');
  await expect(title(page)).toHaveText('Solved!');
});

test('drops or finishes a reply when something else happens first', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) =>
    route.fulfill(route.request().url().endsWith('daily') ? BACK_RANK : PROMOTION),
  );
  await open(page);
  await expect(turn(page)).toHaveText('White to move');
  const correct = async () => {
    await move(page, 'e2', 'e8');
    await expect(status(page)).toHaveText('Correct!');
  };
  await correct();
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.waitForTimeout(700);
  expect(await squareOf(page, 'white.queen')).toEqual([4, 6]);
  expect(await squareOf(page, 'black.rook')).toEqual([0, 0]);
  await expect(status(page)).toBeEmpty();

  // Coming back finds the reply on the board.
  await correct();
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Puzzles' }).click();
  await expect.poll(() => squareOf(page, 'black.rook')).toEqual([4, 0]);
  await page.getByRole('button', { name: 'Hint' }).click();
  await expect(status(page)).toHaveText('Hint: move the rook on e1.');

  await page.getByRole('button', { name: 'Retry' }).click();
  await correct();
  await page.getByRole('button', { name: 'Show solution' }).click();
  await expect(title(page)).toHaveText('Solution');
  await expect.poll(() => squareOf(page, 'white.rook')).toEqual([4, 0]);

  await page.getByRole('button', { name: 'Retry' }).click();
  await correct();
  await page.getByRole('button', { name: 'Next puzzle' }).click();
  await expect(turn(page)).toHaveText('Black to move');
  await page.waitForTimeout(700);
  await expect(page.locator('cg-board piece')).toHaveCount(3);
  await expect(status(page)).toBeEmpty();
});

test('marks a wrong capture, holds it, and then puts both pieces back', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) => route.fulfill(MISS));
  await open(page);
  await page.getByRole('button', { name: 'Hint' }).click();
  await move(page, 'e2', 'a2');
  await expect(missed(page)).toHaveCount(1);
  expect(await shaking(page)).toBe(true);
  await expect(cross(page)).toHaveCount(1);
  expect(await squareOf(page, 'missed', 'square')).toEqual([0, 6]);
  expect(await squareOf(page, 'white.queen')).toEqual([0, 6]);
  await expect(page.locator('cg-board square.best-from:visible')).toHaveCount(1);
  // Nothing else can move meanwhile, not even with the right piece for the other side.
  await move(page, 'e1', 'e8');
  await expect(status(page)).toHaveText('Incorrect move. Try again.');

  await expect(missed(page)).toHaveCount(0);
  await expect(cross(page)).toHaveCount(0);
  await expect.poll(() => squareOf(page, 'white.queen')).toEqual([4, 6]);
  await expect(page.locator('cg-board piece.black.pawn:not(.fading)')).toHaveCount(4);
  await expect(page.locator('cg-board square.best-from:visible')).toHaveCount(1);
  await move(page, 'e2', 'e8');
  await expect(title(page)).toHaveText('Solved!');
});

test('drops a wrong move when the solution or another puzzle replaces it', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) =>
    route.fulfill(route.request().url().endsWith('daily') ? MISS : PROMOTION),
  );
  await open(page);
  await expect(turn(page)).toHaveText('White to move');
  await move(page, 'e2', 'e7');
  await page.getByRole('button', { name: 'Show solution' }).click();
  await expect(missed(page)).toHaveCount(0);
  await page.waitForTimeout(1000);
  await expect(title(page)).toHaveText('Solution');
  expect(await squareOf(page, 'white.queen')).toEqual([4, 0]);

  await page.getByRole('button', { name: 'Retry' }).click();
  await move(page, 'e2', 'e7');
  await page.getByRole('button', { name: 'Next puzzle' }).click();
  await expect(turn(page)).toHaveText('Black to move');
  await expect(missed(page)).toHaveCount(0);
  await page.waitForTimeout(1000);
  await expect(page.locator('cg-board piece')).toHaveCount(3);
  expect(await squareOf(page, 'black.pawn')).toEqual([0, 1]);
});

test('marks a wrong move without motion when asked to reduce it', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('https://lichess.org/**', (route) => route.fulfill(MISS));
  await open(page);
  await expect(turn(page)).toHaveText('White to move');
  // Records whether a piece ever slides.
  await page.evaluate(() => {
    const board = document.querySelector('cg-board')!;
    new MutationObserver(() => {
      if (board.querySelector('piece.anim')) board.setAttribute('data-slid', '');
    }).observe(board, { subtree: true, attributes: true, childList: true });
  });
  await move(page, 'e2', 'e7');
  await expect(missed(page)).toHaveCount(1);
  await expect(cross(page)).toHaveCount(1);
  expect(await shaking(page)).toBe(false);
  await expect(missed(page)).toHaveCount(0);
  await expect.poll(() => squareOf(page, 'white.queen')).toEqual([4, 6]);
  await expect(page.locator('cg-board[data-slid]')).toHaveCount(0);
});

test('highlights the piece to move when asked for a hint', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) =>
    route.fulfill(route.request().url().endsWith('daily') ? BACK_RANK : PROMOTION),
  );
  await open(page);
  const hint = page.getByRole('button', { name: 'Hint' });
  const lit = page.locator('cg-board square.best-from:visible');
  await expect(hint).toBeEnabled();
  await expect(lit).toHaveCount(0);

  await hint.click();
  await expect(status(page)).toHaveText('Hint: move the queen on e2.');
  await expect.poll(() => squareOf(page, 'best-from', 'square')).toEqual([4, 6]);
  await expect(hint).toBeDisabled();
  await miss(page, () => move(page, 'e2', 'e7'));
  await expect(lit).toHaveCount(1);

  await move(page, 'e2', 'e8');
  await expect(status(page)).toHaveText('Correct. Find the next move.');
  await expect(lit).toHaveCount(0);
  await hint.click();
  await expect(status(page)).toHaveText('Hint: move the rook on e1.');
  await expect.poll(() => squareOf(page, 'best-from', 'square')).toEqual([4, 7]);
  await move(page, 'e1', 'e8');
  await expect(turn(page)).toHaveText('You played White');
  await expect(hint).toHaveCount(0);
  await expect(lit).toHaveCount(0);

  await page.getByRole('button', { name: 'Next puzzle' }).click();
  await expect(turn(page)).toHaveText('Black to move');
  await expect(lit).toHaveCount(0);
  await hint.click();
  await expect(status(page)).toHaveText('Hint: move the pawn on h2.');
  await expect.poll(() => squareOf(page, 'best-from', 'square')).toEqual([0, 1]);
});

test('seats Black at the bottom and takes only the right promotion', async ({ page }) => {
  const asked: string[] = [];
  await page.route('https://lichess.org/**', (route) => {
    asked.push(route.request().url());
    return route.fulfill(PROMOTION);
  });
  await open(page);
  await expect(turn(page)).toHaveText('Black to move');
  await page.getByLabel('Random puzzle difficulty').selectOption('Easiest');
  await page.getByRole('button', { name: 'Next puzzle' }).click();
  await expect(page.getByText('Random · Easiest')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Random' })).toHaveAttribute('aria-pressed', 'true');
  expect(asked).toEqual(['daily', 'next?difficulty=easiest'].map((path) => `https://lichess.org/api/puzzle/${path}`));
  await expect(page.locator('.squares .cg-wrap')).toHaveClass(/orientation-black/);

  await move(page, 'h2', 'h1', 'black');
  await miss(page, () => page.getByRole('button', { name: 'queen' }).click());
  await expect(page.getByRole('dialog', { name: 'Promote to' })).toHaveCount(0);
  await expect(page.locator('cg-board piece.black.pawn')).toHaveCount(1);
  await move(page, 'h2', 'h1', 'black');
  await page.getByRole('button', { name: 'knight' }).click();
  await expect(turn(page)).toHaveText('You played Black');
});

test('keeps the puzzle through a bad response, and stops asking when limited', async ({ page }) => {
  let requests = 0;
  const replies = [BACK_RANK, { headers, json: { puzzle: {} } }, { headers, status: 429 }];
  await page.route('https://lichess.org/**', (route) => route.fulfill(replies[requests++]));
  await open(page);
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
  await expect(daily(page)).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Next puzzle' })).toBeDisabled();
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Import PGN' })).toBeVisible();
  await expect(page.locator('cg-board')).toHaveCount(0);
  release();
  await page.getByRole('button', { name: 'Puzzles' }).click();
  await expect(turn(page)).toHaveText('White to move');
});

/** Solved, streak and accuracy. */
const session = (page: Page) => page.getByRole('region', { name: "Today's session" }).locator('dd');

test('plays the solution, retries, and counts the session', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) =>
    route.fulfill(route.request().url().endsWith('daily') ? BACK_RANK : PROMOTION),
  );
  await open(page);
  const retry = page.getByRole('button', { name: 'Retry' });
  const solution = page.getByRole('button', { name: 'Show solution' });
  await expect(session(page)).toHaveText(['0', '0', '—']);
  await expect(retry).toBeDisabled();
  await expect(page.getByText('Back rank mate')).toHaveCount(0);

  await solution.click();
  await expect(solution).toHaveCount(0);
  await expect(title(page)).toHaveText('Solution');
  await expect(page.getByText('Back rank mate')).toBeVisible();
  await expect.poll(() => squareOf(page, 'white.rook')).toEqual([4, 0]);
  await expect(session(page)).toHaveText(['0', '0', '0%']);

  // Solving it after seeing the answer doesn't count.
  await retry.click();
  await expect(turn(page)).toHaveText('White to move');
  await expect.poll(() => squareOf(page, 'white.queen')).toEqual([4, 6]);
  await move(page, 'e2', 'e8');
  await expect(status(page)).toHaveText('Correct. Find the next move.');
  await expect.poll(() => squareOf(page, 'black.rook')).toEqual([4, 0]);
  await move(page, 'e1', 'e8');
  await expect(title(page)).toHaveText('Solved!');
  await expect(session(page)).toHaveText(['0', '0', '0%']);

  await page.getByRole('button', { name: 'Next puzzle' }).click();
  await expect(turn(page)).toHaveText('Black to move');
  await move(page, 'h2', 'h1', 'black');
  await page.getByRole('button', { name: 'knight' }).click();
  await expect(title(page)).toHaveText('Solved!');
  await expect(session(page)).toHaveText(['1', '1', '50%']);

  // The counts and the puzzle outlast a visit to the library.
  await page.getByRole('button', { name: 'Library' }).click();
  await page.getByRole('button', { name: 'Puzzles' }).click();
  await expect(title(page)).toHaveText('Solved!');
  await expect(session(page)).toHaveText(['1', '1', '50%']);
});

test('drops a playing solution when another puzzle loads', async ({ page }) => {
  await page.route('https://lichess.org/**', (route) =>
    route.fulfill(route.request().url().endsWith('daily') ? BACK_RANK : PROMOTION),
  );
  await open(page);
  await page.getByRole('button', { name: 'Show solution' }).click();
  await page.getByRole('button', { name: 'Next puzzle' }).click();
  await expect(turn(page)).toHaveText('Black to move');
  await page.waitForTimeout(1200);
  await expect(turn(page)).toHaveText('Black to move');
  await expect(title(page)).toHaveText('Find the best move');
});
