import { expect, type Page } from '@playwright/test';
import pg from 'pg';

export const DB = process.env.DATABASE_URL ?? 'postgres://chess:chess@localhost:5432/chess_tournament';

export async function signIn(page: Page, name: string) {
  await page.goto('/');
  const signOut = page.getByRole('button', { name: 'Sign out' });
  if (await signOut.isVisible()) await signOut.click();
  await page.getByLabel('Dev user name').fill(name);
  await page.getByRole('button', { name: 'Dev sign in' }).click();
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
}

/** Admins are only ever made in the database, as in production. */
export async function makeAdmin(username: string) {
  const client = new pg.Client({ connectionString: DB });
  await client.connect();
  await client.query(`update users set role = 'admin' where username = $1`, [username]);
  await client.end();
}

/** Start a friendly game through the API's development-only endpoint. Returns its id. */
export async function startFriendlyGame(as: string, white: string, black: string, startInMs?: number) {
  const res = await fetch('http://localhost:3001/api/dev/games', {
    method: 'POST',
    headers: { authorization: `Bearer dev:${as}`, 'content-type': 'application/json' },
    body: JSON.stringify({ white, black, startInMs }),
  });
  if (!res.ok) throw new Error(`could not start a game: ${res.status} ${await res.text()}`);
  return ((await res.json()) as { id: string }).id;
}

/** Click-move on a chessground board (works for either orientation). */
export async function move(page: Page, from: string, to: string) {
  const board = page.locator('cg-board');
  // Let page-entrance animations settle so the board isn't measured mid-motion.
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity));
  const box = (await board.boundingBox())!;
  const flipped = (await page.locator('.cg-wrap').getAttribute('class'))!.includes('orientation-black');
  const sq = box.width / 8;
  const at = (s: string) => {
    let f = s.charCodeAt(0) - 97;
    let r = Number(s[1]);
    if (flipped) { f = 7 - f; r = 9 - r; }
    return { x: box.x + (f + 0.5) * sq, y: box.y + (8 - r + 0.5) * sq };
  };
  const a = at(from);
  const b = at(to);
  await page.mouse.click(a.x, a.y);
  await page.mouse.click(b.x, b.y);
}
