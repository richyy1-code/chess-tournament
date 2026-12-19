import type { AuthAdapter } from './auth.ts';

/**
 * Local development and browser tests only: "Authorization: Bearer dev:<name>"
 * signs in as <name>. loadEnv refuses to enable this in production.
 */
export function devAuth(): AuthAdapter {
  const NAME = /^[a-z0-9_]{1,24}$/;
  const parse = (h: string | undefined) => {
    const m = h?.match(/^Bearer dev:(.+)$/);
    return m && NAME.test(m[1]) ? m[1] : null;
  };
  return {
    middleware: (_req, _res, next) => next(),
    authId: (req) => {
      const name = parse(req.header('authorization'));
      return name ? `dev_${name}` : null;
    },
    verifyToken: async (token) => {
      const name = parse(`Bearer ${token}`);
      return name ? `dev_${name}` : null;
    },
    profile: async (authId) => {
      const name = authId.replace(/^dev_/, '');
      return { email: `${name}@dev.local`, username: name };
    },
  };
}
