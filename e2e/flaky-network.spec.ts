import { test, expect, type Page } from '@playwright/test';
import { move, signIn, startFriendlyGame } from './helpers.ts';

const run = Math.random().toString(36).slice(2, 7);

/** The move list shows `san` (the game state reached the page). */
const sees = (p: Page, san: string) => expect(p.locator('li', { hasText: san }).first()).toBeVisible({ timeout: 30_000 });

test('a game survives a connection that keeps dropping', async ({ browser }) => {
  test.setTimeout(150_000);
  const ac = await browser.newContext();
  const bc = await browser.newContext();
  const a = await ac.newPage();
  const b = await bc.newPage();
  const white = `fw_${run}`;
  const black = `fb_${run}`;
  await signIn(a, white);
  await signIn(b, black);
  const id = await startFriendlyGame(white, white, black);
  await a.goto(`/games/${id}`);
  await b.goto(`/games/${id}`);

  await expect(a.getByText('Your move.')).toBeVisible();
  await move(a, 'e2', 'e4');
  await expect(b.getByText('Your move.')).toBeVisible();
  await move(b, 'e7', 'e5');
  await sees(a, 'e4  e5');

  // 1. White drops off and tries to move while offline: the move is refused and the
  //    board goes back, so the same move can be played once the connection returns.
  await ac.setOffline(true);
  await expect(a.getByText('Reconnecting… your clock keeps running.')).toBeVisible({ timeout: 30_000 });
  await expect(b.getByText(`${white} disconnected`)).toBeVisible({ timeout: 30_000 });
  await move(a, 'g1', 'f3');
  await expect(a.getByText(/your move was not sent|Checking whether your move arrived/)).toBeVisible();
  await ac.setOffline(false);
  await expect(a.getByText('Reconnecting… your clock keeps running.')).toBeHidden({ timeout: 30_000 });
  await expect(b.getByText(`${white} disconnected`)).toBeHidden({ timeout: 30_000 });
  await expect(a.getByText('Your move.')).toBeVisible();
  await move(a, 'g1', 'f3');
  await sees(b, 'Nf3');

  // 2. Black's move is played while White is away: White sees it on return and can answer.
  await ac.setOffline(true);
  await expect(a.getByText('Reconnecting… your clock keeps running.')).toBeVisible({ timeout: 30_000 });
  await move(b, 'b8', 'c6');
  await sees(b, 'Nf3  Nc6');
  await ac.setOffline(false);
  await sees(a, 'Nf3  Nc6');
  await expect(a.getByText('Your move.')).toBeVisible();
  await move(a, 'f1', 'c4');
  await sees(b, 'Bc4');

  // 3. Quick drops on both sides between moves: every move still goes through.
  const flap = async (ctx: typeof ac) => {
    for (let i = 0; i < 3; i++) {
      await ctx.setOffline(true);
      await new Promise((r) => setTimeout(r, 700));
      await ctx.setOffline(false);
      await new Promise((r) => setTimeout(r, 300));
    }
  };
  await flap(bc);
  await expect(b.getByText('Your move.')).toBeVisible({ timeout: 30_000 });
  await move(b, 'g8', 'f6');
  await sees(a, 'Bc4  Nf6');
  await flap(ac);
  await expect(a.getByText('Your move.')).toBeVisible({ timeout: 30_000 });
  await move(a, 'd2', 'd3');
  await sees(b, 'd3');
  await expect(b.getByText('Your move.')).toBeVisible();
  // Nobody forfeited along the way.
  await expect(a.getByText(/wins|Draw|aborted/)).toHaveCount(0);
});
