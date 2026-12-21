import { z } from 'zod';

/** Treat empty strings (e.g. `KEY=` in .env) as unset. */
const optional = <T extends z.ZodType>(t: T) => z.preprocess((v) => (v === '' ? undefined : v), t.optional());

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().url(),
  REDIS_URL: optional(z.string().url()),
  /** Comma-separated list of allowed browser origins. */
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  /** Clerk keys (dashboard > API keys). Without them sign-in is disabled. */
  CLERK_SECRET_KEY: optional(z.string().startsWith('sk_')),
  CLERK_PUBLISHABLE_KEY: optional(z.string().startsWith('pk_')),
  /** Comma-separated emails that are made admins when they sign in (bootstrap the first admin). */
  ADMIN_EMAILS: optional(z.string()),
  /** Stockfish search depth for fair-play analysis; 0 turns analysis off. */
  FAIR_PLAY_DEPTH: z.coerce.number().int().min(0).max(30).default(12),
  /** Stockfish depth for player game reviews (0 turns reviews off). */
  REVIEW_DEPTH: z.coerce.number().int().min(0).max(30).default(14),
  /**
   * Web Push keys, so notifications reach phones and computers even with the
   * site closed. Generate once with `npx web-push generate-vapid-keys`.
   * Without them, notifications stay in the site's bell.
   */
  VAPID_PUBLIC_KEY: optional(z.string().min(20)),
  VAPID_PRIVATE_KEY: optional(z.string().min(20)),
  /** Contact for push services, e.g. mailto:you@example.com or the site URL. */
  VAPID_SUBJECT: z.string().default('https://richyy1-code.github.io/chess-tournament/'),
  /**
   * Admin email announcements through Brevo (free plan: 300 a day). API key
   * from Brevo > SMTP & API > API keys. EMAIL_FROM must be a sender verified
   * in Brevo. Without both, the admin page's announcement form is off.
   */
  BREVO_API_KEY: optional(z.string().min(20)),
  EMAIL_FROM: optional(z.email()),
  EMAIL_FROM_NAME: z.string().default('Chess Tournament'),
  /** Stop emailing for the rest of the UTC day after this many (keeps under the free 300). */
  EMAIL_DAILY_LIMIT: z.coerce.number().int().min(0).default(280),
  /** The website, for the link in emails. */
  SITE_URL: z.url().default('https://richyy1-code.github.io/chess-tournament'),
  /** Development only: accept "Bearer dev:<name>" instead of Clerk. */
  DEV_AUTH: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
}).refine((e) => !(e.DEV_AUTH && e.NODE_ENV === 'production'), {
  message: 'DEV_AUTH must never be enabled in production',
  path: ['DEV_AUTH'],
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment:\n${issues}`);
  }
  return parsed.data;
}

export const corsOrigins = (env: Env) => env.CORS_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
