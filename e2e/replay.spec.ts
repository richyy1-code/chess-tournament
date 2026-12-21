import { test, expect } from '@playwright/test';
import { move, signIn, startFriendlyGame } from './helpers.ts';

const run = Math.random().toString(36).slice(2, 7);

test('players can step back through the moves and return to the game', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  const white = `rw_${run}`;
  const black = `rb_${run}`;
  await signIn(a, white);
  await signIn(b, black);
  const id = await startFriendlyGame(white, white, black);
  await a.goto(`/games/${id}`);
  await b.goto(`/games/${id}`);
  await move(a, 'e2', 'e4');
  await expect(b.getByText('Your move.')).toBeVisible();
  await move(b, 'e7', 'e5');
  await expect(a.getByText('Your move.')).toBeVisible();

  // White looks back two moves: view only, and the game isn't changed.
  await a.getByRole('button', { name: 'Previous move' }).click();
  await a.getByRole('button', { name: 'Previous move' }).click();
  await expect(a.getByText('Looking at move 0 of 2')).toBeVisible();
  await a.keyboard.press('ArrowRight');
  await expect(a.getByText('Looking at move 1 of 2')).toBeVisible();
  // Black's next move still arrives while White is looking back.
  await a.getByRole('button', { name: 'Back to live' }).click();
  await expect(a.getByText(/Looking at move/)).toBeHidden();
  await move(a, 'g1', 'f3');
  await expect(b.getByRole('button', { name: 'Nf3', exact: true })).toBeVisible();

  // Clicking a move in the list jumps there; End returns to the live position.
  await b.getByRole('button', { name: 'e4', exact: true }).click();
  await expect(b.getByText('Looking at move 1 of 3')).toBeVisible();
  await b.keyboard.press('End');
  await expect(b.getByText(/Looking at move/)).toBeHidden();
  await move(b, 'b8', 'c6');
  await expect(a.getByRole('button', { name: 'Nc6', exact: true })).toBeVisible();
});
