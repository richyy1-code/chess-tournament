/**
 * Provision an administrator (spec §2: admins are created through a secure
 * process, never from the browser). Run with database access:
 *
 *   npm run admin:grant -w @ct/api -- --email you@example.com --reason "Founding admin"
 *
 * If the person hasn't signed in yet, a user row is created; their first
 * Clerk sign-in with the same email links to it. Use --revoke to demote.
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { createDb, schema } from '@ct/database';

const { values } = parseArgs({
  options: { email: { type: 'string' }, reason: { type: 'string' }, actor: { type: 'string' }, revoke: { type: 'boolean', default: false } },
});
const email = values.email?.trim().toLowerCase();
if (!email || !values.reason) {
  console.error('Usage: admin:grant -- --email <email> --reason "<why>" [--actor <admin email>] [--revoke]');
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const { db, pool } = createDb(url);
const { users, playerProfiles, auditLogs } = schema;
const role = values.revoke ? 'player' : 'admin';

try {
  await db.transaction(async (tx) => {
    let [user] = await tx.select().from(users).where(eq(users.email, email));
    if (!user) {
      if (values.revoke) throw new Error(`No user with email ${email}`);
      const username = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 20).padEnd(3, '0');
      [user] = await tx.insert(users).values({ email, username: `${username}_admin`, role }).returning();
      await tx.insert(playerProfiles).values({ userId: user.id });
    } else {
      [user] = await tx.update(users).set({ role, updatedAt: new Date() }).where(eq(users.id, user.id)).returning();
    }
    let actorId = user.id; // bootstrap: the first admin grants themselves
    if (values.actor) {
      const [actor] = await tx.select().from(users).where(eq(users.email, values.actor.toLowerCase()));
      if (!actor || actor.role !== 'admin') throw new Error('--actor must be an existing admin');
      actorId = actor.id;
    }
    await tx.insert(auditLogs).values({
      adminId: actorId,
      action: values.revoke ? 'admin.revoke' : 'admin.grant',
      reason: values.reason!,
      details: { targetUserId: user.id, email, via: 'cli' },
    });
    console.log(`${email} is now ${role}.`);
  });
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
