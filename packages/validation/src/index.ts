/** Input schemas shared by the web forms and the API. */
import { z } from 'zod';

export const timeControlSchema = z.object({
  minutes: z.number().min(1).max(90).multipleOf(0.5),
  increment: z.int().min(0).max(60),
}).strict();

export const createTournamentSchema = z
  .object({
    name: z.string().trim().min(3).max(120),
    description: z.string().trim().max(2000).optional(),
    /** UTC instant, ISO 8601. */
    registrationClosesAt: z.iso.datetime(),
    startsAt: z.iso.datetime(),
    maxParticipants: z.int().min(4).max(1024),
    /** Admin override of the default league round count. */
    leagueRounds: z.int().min(1).max(12).optional(),
    /** Minutes per side and increment seconds. Defaults to 15+0. */
    timeControl: timeControlSchema.optional(),
  })
  .strict()
  .refine((t) => Date.parse(t.registrationClosesAt) < Date.parse(t.startsAt), {
    message: 'Registration must close before the tournament starts',
    path: ['registrationClosesAt'],
  });

export type CreateTournamentInput = z.infer<typeof createTournamentSchema>;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_]{3,24}$/, 'Use 3 to 24 letters, numbers or underscores');

export const updateProfileSchema = z
  .object({
    username: usernameSchema.optional(),
    bio: z.string().trim().max(500).nullable().optional(),
    avatarUrl: z.url({ protocol: /^https$/ }).max(500).nullable().optional(),
    timeZone: z
      .string()
      .refine((tz) => {
        try {
          new Intl.DateTimeFormat('en-US', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      }, 'Unknown time zone')
      .optional(),
  })
  .strict();

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/** Tournament admin actions: the audit log records who did what and when; a note is optional. */
export const adminActionSchema = z.object({ reason: z.string().trim().max(500).optional() }).strict();

/** Fair-play decisions keep a required reason, because the player is shown it. */
export const decisionSchema = z.object({ reason: z.string().trim().min(3).max(500) }).strict();

export const updateTournamentSchema = z
  .object({
    name: z.string().trim().min(3).max(120).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    registrationClosesAt: z.iso.datetime().optional(),
    startsAt: z.iso.datetime().optional(),
    maxParticipants: z.int().min(4).max(1024).optional(),
    leagueRounds: z.int().min(1).max(12).nullable().optional(),
    timeControl: timeControlSchema.optional(),
    reason: z.string().trim().max(500).optional(),
  })
  .strict();

export const appealSchema = z.object({ statement: z.string().trim().min(20).max(2000) }).strict();
export const appealDecisionSchema = z.object({ grant: z.boolean(), reason: z.string().trim().min(3).max(500) }).strict();
