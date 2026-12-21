import { test, expect } from '@playwright/test';
import { move, signIn, startFriendlyGame } from './helpers.ts';

const run = Math.random().toString(36).slice(2, 7);

test('review marks each move on the board and shows book moves', async ({ browser }) => {
  test.setTimeout(90_000);
  const a = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const b = await (await browser.newContext()).newPage();
  const white = `vw_${run}`;
  const black = `vb_${run}`;
  await signIn(a, white);
  await signIn(b, black);
  const id = await startFriendlyGame(white, white, black);
  await a.goto(`/games/${id}`);
  await b.goto(`/games/${id}`);
  // 1. e4 e5 2. Nf3 Nc6 3. Bb5: the Ruy Lopez.
  for (const [p, from, to] of [[a, 'e2', 'e4'], [b, 'e7', 'e5'], [a, 'g1', 'f3'], [b, 'b8', 'c6'], [a, 'f1', 'b5']] as const) {
    await move(p, from, to);
    await expect((p === a ? b : a).getByText('Your move.')).toBeVisible();
  }
  await b.getByRole('button', { name: 'Resign' }).click();
  await b.getByRole('button', { name: 'Confirm resign' }).click();
  await expect(a.getByText(/wins by resignation/)).toBeVisible();

  await a.getByRole('link', { name: 'Review with Stockfish' }).click();
  await expect(a.getByText('Ruy Lopez', { exact: false }).first()).toBeVisible({ timeout: 60_000 });
  // Step to 3. Bb5: a book move, badge on b5 and its square tinted.
  await a.keyboard.press('End');
  await expect(a.getByText('Bb5 is a book move')).toBeVisible();
  await expect(a.locator('cg-board square.kind-book')).toHaveCount(1);
  await expect(a.locator('.square-mark')).toHaveCount(1);
  await a.screenshot({ path: test.info().outputPath('review.png') });
});
