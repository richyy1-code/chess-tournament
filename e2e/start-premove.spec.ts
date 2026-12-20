import { test, expect } from '@playwright/test';
import { move, signIn, startFriendlyGame } from './helpers.ts';

const run = Math.random().toString(36).slice(2, 7);

test('a game that starts while the page is open can be played, with premoves', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  const white = `sw_${run}`;
  const black = `sb_${run}`;
  await signIn(a, white);
  await signIn(b, black);

  // The game starts 4 seconds after White opens it, before Black has even arrived.
  const id = await startFriendlyGame(white, white, black, 4000);
  await a.goto(`/games/${id}`);
  await expect(a.getByText('Starts soon.')).toBeVisible();
  await expect(a.getByText('Your move.')).toBeVisible({ timeout: 10_000 });
  // Regression: the board used to ignore input if it loaded before the start.
  await move(a, 'e2', 'e4');

  await b.goto(`/games/${id}`);
  await expect(b.getByText('Your move.')).toBeVisible();
  await move(b, 'e7', 'e5');

  // White's turn: Black queues a premove, which plays as soon as White moves.
  await expect(a.getByText('Your move.')).toBeVisible();
  await move(b, 'b8', 'c6');
  await expect(b.getByText("Opponent's move.")).toBeVisible();
  await move(a, 'g1', 'f3');
  await expect(a.locator('li', { hasText: 'Nc6' })).toBeVisible();
  await expect(a.getByText('Your move.')).toBeVisible();
});
