import { clerkClient, clerkMiddleware, getAuth } from '@clerk/express';
import type { AuthAdapter } from './auth.ts';

/** Clerk-backed identity. Needs CLERK_SECRET_KEY and CLERK_PUBLISHABLE_KEY in the environment. */
export function clerkAuth(): AuthAdapter {
  return {
    middleware: clerkMiddleware(),
    authId: (req) => getAuth(req).userId ?? null,
    async profile(authId) {
      const u = await clerkClient.users.getUser(authId);
      const email = u.primaryEmailAddress?.emailAddress ?? u.emailAddresses[0]?.emailAddress;
      if (!email) throw new Error('Clerk user has no email address');
      return { email, username: u.username };
    },
  };
}
