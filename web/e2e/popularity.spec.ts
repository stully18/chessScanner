import { expect, test } from '@playwright/test';

const headers = { 'access-control-allow-origin': '*' };
const base = 'https://api.chess.com/pub/player/ann/games/';
const games = ['1. e4 e5 2. Nf3 Nc6', '1. e4 c5 2. Nf3 d6', '1. d4 d5', '1. d4 Nf6'].map((moves, i) => ({
  url: `https://www.chess.com/game/live/${i}`,
  rules: 'chess',
  end_time: 1_800_000_000 - i,
  pgn: `[White "Ann"]\n[Black "Opponent${i}"]\n\n${moves} *`,
  white: { username: 'Ann' },
  black: { username: `Opponent${i}` },
}));

test('shows the most played move for the viewed position and variation', async ({ page }) => {
  await page.route('https://api.chess.com/**', (route) =>
    route.fulfill({
      headers,
      json: route.request().url() === `${base}archives` ? { archives: [`${base}2026/12`] } : { games },
    }),
  );
  await page.goto('/?player=Ann');
  await page.getByRole('button', { name: /Opponent0/ }).click();
  await page.getByRole('button', { name: 'Start review' }).click();

  const card = page.getByRole('region', { name: 'Move review' });
  const button = card.getByRole('button', { name: 'Most played move' });
  const result = card.locator('[aria-live]');
  await button.click();
  await expect(result).toHaveText('e4, d4 · 50% of 4 games · Loaded Chess.com games');
  // The position before 1. e4 is still the start.
  await page.keyboard.press('ArrowRight');
  await expect(result).toHaveText(/^e4, d4/);
  await page.keyboard.press('ArrowRight');
  await expect(result).toHaveText('');
  await button.click();
  await expect(result).toHaveText('e5, c5 · 50% of 2 games · Loaded Chess.com games');

  // In a variation, the position on the board counts.
  await page.keyboard.press('Home');
  const box = (await page.locator('cg-board').boundingBox())!;
  await expect(async () => {
    // The board takes no moves until the jump home has played.
    for (const [x, y] of [[3, 6], [3, 4]]) {
      await page.mouse.click(box.x + ((x + 0.5) * box.width) / 8, box.y + ((y + 0.5) * box.height) / 8);
    }
    await expect(card.getByRole('heading')).toHaveText('Variation', { timeout: 200 });
  }).toPass();
  await expect(result).toHaveText('');
  await button.click();
  await expect(result).toHaveText('d5, Nf6 · 50% of 2 games · Loaded Chess.com games');
});
