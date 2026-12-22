import { test, expect } from '@playwright/test';
import { makeAdmin, signIn } from './helpers.ts';

const run = Math.random().toString(36).slice(2, 7);
const admin = `admin_${run}`;

test.beforeAll(async ({ browser }) => {
  // Create the admin's account by signing in once, then promote it in the database
  // (the only way to become an admin, as in production).
  const page = await browser.newPage();
  await signIn(page, admin);
  await makeAdmin(admin);
  await page.close();
});

test('admin creates a tournament, players register, conflicts are rejected', async ({ page, browser }) => {
  test.setTimeout(60_000);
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
    await row.getByRole('button', { name: 'Open registration' }).click();
    await expect(row.getByText('Registration open')).toBeVisible();
  }

  // A player registers for the morning tournament...
  await signIn(page, `player_${run}`);
  await page.getByRole('link', { name: 'Tournaments' }).click();
  await page.getByRole('link', { name: new RegExp(`Morning ${run}`) }).click();
  await expect(page.getByText('League round 1')).toBeVisible();
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText('Registered', { exact: true })).toBeVisible();
  // Players don't see who else entered, or how many: no Players tab, only the cap.
  await expect(page.getByRole('tab', { name: /Players/ })).toHaveCount(0);
  await expect(page.getByText('Max players')).toBeVisible();

  // ...and is turned away from one that overlaps.
  await page.getByRole('link', { name: 'Tournaments' }).click();
  await page.getByRole('link', { name: new RegExp(`Clash ${run}`) }).click();
  await page.getByRole('button', { name: 'Register' }).click();
  await expect(page.getByText(`This clashes with your sessions in Morning ${run}`)).toBeVisible();

  // Players can't reach the admin dashboard.
  await page.goto('/admin');
  await expect(page.getByText('Admins only.')).toBeVisible();

  // The admin dashboard lists who registered.
  const adminPage = await browser.newPage();
  await signIn(adminPage, admin);
  await adminPage.getByRole('link', { name: 'Admin', exact: true }).click();
  const row = adminPage.locator('li', { hasText: `Morning ${run}` }).first();
  await row.getByRole('button', { name: 'Show 1 registered' }).click();
  await expect(row.getByRole('link', { name: `player_${run}` })).toBeVisible();
});
