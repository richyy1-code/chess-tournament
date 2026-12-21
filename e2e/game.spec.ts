import { test, expect } from '@playwright/test';
import { move, signIn, startFriendlyGame } from './helpers.ts';

const run = Math.random().toString(36).slice(2, 7);
const alice = `alice_${run}`;
const bob = `bob_${run}`;

test('two players play a live game in separate browsers', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await signIn(a, alice);
  await signIn(b, bob);

  // A friendly game, Alice White, Bob Black (development-only endpoint).
  const gameUrl = `/games/${await startFriendlyGame(alice, alice, bob)}`;

  // Each player finds it under My games.
  await a.getByRole('link', { name: 'My games' }).click();
  await a.getByRole('link', { name: new RegExp(`${alice} vs ${bob}`) }).click();
  await b.goto(gameUrl);
  await expect(a.getByText('Your move.')).toBeVisible();
  await expect(b.getByText("Opponent's move.")).toBeVisible();
  await expect(b.locator('.cg-wrap')).toHaveClass(/orientation-black/);

  await move(a, 'f2', 'f3');
  await expect(b.getByText('Your move.')).toBeVisible();
  // Bob refreshes mid-game: the server restores the position (spec §9).
  await b.reload();
  await expect(b.getByText('Your move.')).toBeVisible();
  await expect(b.locator('li', { hasText: 'f3' })).toBeVisible();
  // While Bob's page reloaded, Alice may briefly see the disconnect notice; it clears on return.
  await expect(a.getByText(/disconnected/)).toHaveCount(0);

  await move(b, 'e7', 'e5');
  await expect(a.getByText('Your move.')).toBeVisible();
  await move(a, 'g2', 'g4');
  await expect(b.getByText('Your move.')).toBeVisible();
  await move(b, 'd8', 'h4');

  for (const p of [a, b]) await expect(p.getByText(`${bob} wins by checkmate.`)).toBeVisible();
  // The game-over card lands on the board: a win for Bob, a loss for Alice. A tap clears it.
  await expect(b.getByText('You won!')).toBeVisible();
  await expect(a.getByText('You lost')).toBeVisible();
  await a.getByRole('button', { name: /You lost/ }).click();
  await expect(a.getByText('You lost')).toHaveCount(0);
  // Finished games are read-only: no resign button.
  await expect(a.getByRole('button', { name: 'Resign' })).toHaveCount(0);
});
