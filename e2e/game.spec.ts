import { test, expect } from '@playwright/test';
import { makeAdmin, move, signIn } from './helpers.ts';

const run = Math.random().toString(36).slice(2, 7);
const admin = `gadmin_${run}`;
const alice = `alice_${run}`;
const bob = `bob_${run}`;

test('two players play a live game in separate browsers', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  const adm = await (await browser.newContext()).newPage();
  await signIn(a, alice);
  await signIn(b, bob);
  await signIn(adm, admin);
  await makeAdmin(admin);

  // The admin starts a test game: Alice White, Bob Black.
  await adm.reload();
  await adm.getByRole('link', { name: 'Admin', exact: true }).click();
  await adm.locator('#f-white').fill(alice);
  await adm.locator('#f-black').fill(bob);
  await adm.locator('#f-reason').fill('E2E game');
  await adm.getByRole('button', { name: 'Start game' }).click();
  await expect(adm).toHaveURL(/\/games\//);
  const gameUrl = adm.url().replace(/^https?:\/\/[^/]+/, '');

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

  for (const p of [a, b, adm]) await expect(p.getByText(`${bob} wins by checkmate.`)).toBeVisible();
  // Finished games are read-only: no resign button.
  await expect(a.getByRole('button', { name: 'Resign' })).toHaveCount(0);
});
