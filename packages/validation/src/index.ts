/** Input schemas shared by the web forms and the API. */
import { z } from 'zod';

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
  })
  .refine((t) => Date.parse(t.registrationClosesAt) < Date.parse(t.startsAt), {
    message: 'Registration must close before the tournament starts',
    path: ['registrationClosesAt'],
  });

export type CreateTournamentInput = z.infer<typeof createTournamentSchema>;
