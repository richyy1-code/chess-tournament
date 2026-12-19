import { test, expect, type Page } from '@playwright/test';
import pg from 'pg';

const run = Math.random().toString(36).slice(2, 7);
const admin = `admin_${run}`;

async function signIn(page: Page, name: string) {
  await page.goto('/');
  const signOut = page.getByRole('button', { name: 'Sign out' });
  if (await signOut.isVisible()) await signOut.click();
  await page.getByLabel('Dev user name').fill(name);
  await page.getByRole('button', { name: 'Dev sign in' }).click();
  await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
}

test.beforeAll(async ({ browser }) => {
  // Create the admin's account by signing in once, then promote it in the database
  // (the only way to become an admin, as in production).
  const page = await browser.newPage();
  await signIn(page, admin);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? 'postgres://chess:chess@localhost:5432/chess_tournament' });
  await client.connect();
  await client.query(`update users set role = 'admin' where username = $1`, [admin]);
  await client.end();
  await page.close();
});

test('admin creates a tournament, players register, conflicts are rejected', async ({ page }) => {
  await signIn(page, admin);
  await page.reload();
  await page.getByRole('link', { name: 'Admin', exact: true }).click();

  // Two tournaments 20 minutes apart, far enough ahead not to collide with other runs.
  const day = 400 + Math.floor(Math.random() * 3000);
  const at = (mins: number) => {
    const d = new Date(Date.now() + day * 86400e3);
    d.setHours(10, mins, 0, 0);
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  for (const [name, start] of [[`Morning ${run}`, 0], [`Clash ${run}`, 20]] as const) {
    await page.locator('#t-name').fill(name);
    await page.locator('#t-start').fill(at(start));
    await page.locator('#t-close').fill(at(start - 60 < 0 ? 0 : start).replace(/T10/, 'T09'));
    await page.locator('#t-max').fill('4');
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByText('Tournament created as a draft')).toBeVisible();
    const row = page.locator('li', { hasText: name });
    await row.getByPlaceholder('Reason').fill('E2E test');
    await row.getByRole('button', { name: 'Open registration' }).click();
    await expect(row.getByText('Registration open')).toBeVisible();
  }

  // A player registers for the morning tournament...
  await signIn(page, `player_${run}`);
  await page.getByRole('link', { name: 'Tournaments' }).click();
  await page.getByRole('link', { name: new RegExp(`Morning ${run}`) }).click();
  await expect(page.getByText('League round 1')).toBeVisible();
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText("You're registered.")).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: `player_${run}` })).toBeVisible();

  // ...and is turned away from one that overlaps.
  await page.getByRole('link', { name: 'Tournaments' }).click();
  await page.getByRole('link', { name: new RegExp(`Clash ${run}`) }).click();
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText(`This clashes with your sessions in Morning ${run}`)).toBeVisible();

  // Players can't reach the admin dashboard.
  await page.goto('/admin');
  await expect(page.getByText('Administrators only.')).toBeVisible();
});
