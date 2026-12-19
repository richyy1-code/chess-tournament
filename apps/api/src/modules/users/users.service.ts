import { eq, sql } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import type { CurrentUser, IdentityProfile } from '../../middleware/auth.ts';
import { audit } from '../audit/audit.ts';

const { users, playerProfiles } = schema;

const toCurrent = (u: typeof users.$inferSelect): CurrentUser => ({
  id: u.id, authId: u.authId!, email: u.email, username: u.username, role: u.role,
});

/** Lower-case, 3 to 24 chars of a-z, 0-9 and _. */
export function baseUsername(profile: IdentityProfile): string {
  const raw = (profile.username ?? profile.email.split('@')[0]).toLowerCase().replace(/[^a-z0-9_]/g, '_');
  return (raw.replace(/_+/g, '_').replace(/^_|_$/g, '') || 'player').slice(0, 20).padEnd(3, '0');
}

/**
 * Find the local user for an identity, creating it on first sign-in.
 * A pre-provisioned row with the same email (for example an admin created
 * by the CLI) is linked instead of duplicated. New users are always players.
 */
export async function ensureUser(
  db: Db, authId: string, fetchProfile: () => Promise<IdentityProfile>, opts: { admins?: string[] } = {},
): Promise<CurrentUser> {
  const user = await findOrCreate(db, authId, fetchProfile);
  return opts.admins?.includes(user.email) && user.role !== 'admin' ? bootstrapAdmin(db, user) : user;
}

async function findOrCreate(db: Db, authId: string, fetchProfile: () => Promise<IdentityProfile>): Promise<CurrentUser> {
  const [existing] = await db.select().from(users).where(eq(users.authId, authId));
  if (existing) return toCurrent(existing);
  const profile = await fetchProfile();
  try {
    return await createOrLink(db, authId, profile);
  } catch (e) {
    // Two first requests at once (e.g. parallel page loads): the other one won, use its row.
    if (isUniqueViolation(e)) {
      const [row] = await db.select().from(users).where(eq(users.authId, authId));
      if (row) return toCurrent(row);
    }
    throw e;
  }
}

/** ADMIN_EMAILS (verified sign-in emails) become admins on their next request. Audited. */
async function bootstrapAdmin(db: Db, user: CurrentUser): Promise<CurrentUser> {
  return db.transaction(async (tx) => {
    const [row] = await tx.update(users).set({ role: 'admin', updatedAt: new Date() }).where(eq(users.id, user.id)).returning();
    await audit(tx, user.id, 'admin.grant', 'Listed in ADMIN_EMAILS', { userId: user.id, email: user.email, via: 'ADMIN_EMAILS' });
    return toCurrent(row);
  });
}

/** Parse ADMIN_EMAILS: comma-separated, case-insensitive. */
export const parseAdminEmails = (v?: string) => (v ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);

export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } };
  return err.code === '23505' || err.cause?.code === '23505';
}

async function createOrLink(db: Db, authId: string, profile: IdentityProfile): Promise<CurrentUser> {
  const email = profile.email.toLowerCase();
  return db.transaction(async (tx) => {
    const [byEmail] = await tx.select().from(users).where(eq(users.email, email)).for('update');
    if (byEmail) {
      if (byEmail.authId && byEmail.authId !== authId) throw new Error('Email is linked to another account');
      const [linked] = await tx.update(users).set({ authId, updatedAt: new Date() }).where(eq(users.id, byEmail.id)).returning();
      await tx.insert(playerProfiles).values({ userId: linked.id }).onConflictDoNothing();
      return toCurrent(linked);
    }
    const base = baseUsername(profile);
    const [{ taken }] = await tx
      .select({ taken: sql<number>`count(*)::int` })
      .from(users)
      .where(sql`${users.username} = ${base} or ${users.username} like ${base + '\\_%'}`);
    const username = taken === 0 ? base : `${base}_${taken + 1}`;
    const [created] = await tx.insert(users).values({ authId, email, username }).returning();
    await tx.insert(playerProfiles).values({ userId: created.id });
    return toCurrent(created);
  });
}

export async function getMe(db: Db, userId: string) {
  const [row] = await db
    .select({
      id: users.id, email: users.email, username: users.username, role: users.role, createdAt: users.createdAt,
      rating: playerProfiles.rating, bio: playerProfiles.bio, avatarUrl: playerProfiles.avatarUrl, timeZone: playerProfiles.timeZone,
    })
    .from(users)
    .innerJoin(playerProfiles, eq(playerProfiles.userId, users.id))
    .where(eq(users.id, userId));
  return row;
}

export async function updateProfile(
  db: Db,
  userId: string,
  patch: { username?: string; bio?: string | null; avatarUrl?: string | null; timeZone?: string },
): Promise<'ok' | 'username_taken'> {
  const { username, ...profile } = patch;
  try {
    await db.transaction(async (tx) => {
      if (username) await tx.update(users).set({ username, updatedAt: new Date() }).where(eq(users.id, userId));
      if (Object.keys(profile).length) await tx.update(playerProfiles).set(profile).where(eq(playerProfiles.userId, userId));
    });
    return 'ok';
  } catch (e) {
    if (isUniqueViolation(e)) return 'username_taken';
    throw e;
  }
}
