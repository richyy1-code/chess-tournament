import { describe, it, expect } from 'vitest';
import { createTournamentSchema } from './index.ts';

const ok = {
  name: 'Winter Rapid',
  registrationClosesAt: '2027-01-10T15:00:00Z',
  startsAt: '2027-01-10T16:00:00Z',
  maxParticipants: 32,
};

describe('createTournamentSchema', () => {
  it('accepts a valid tournament', () => {
    expect(createTournamentSchema.parse(ok).name).toBe('Winter Rapid');
  });
  it('rejects too few participants and bad ordering', () => {
    expect(createTournamentSchema.safeParse({ ...ok, maxParticipants: 3 }).success).toBe(false);
    expect(createTournamentSchema.safeParse({ ...ok, registrationClosesAt: '2027-01-10T17:00:00Z' }).success).toBe(false);
  });
});
