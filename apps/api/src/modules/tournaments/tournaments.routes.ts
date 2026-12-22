import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { Db } from '@ct/database';
import { adminActionSchema, createTournamentSchema, updateTournamentSchema } from '@ct/validation';
import { DomainError } from '../../lib/errors.ts';
import * as svc from './tournaments.service.ts';

const idParam = z.uuid();

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new DomainError(400, 'invalid', 'Invalid request', r.error.issues);
  return r.data;
}
const tid = (raw: string | string[]) => {
  const r = idParam.safeParse(raw);
  if (!r.success) throw new DomainError(404, 'not_found', 'Tournament not found');
  return r.data;
};

/** Public reads (signed-in players also see whether they're registered). */
export function publicTournamentsRouter(db: Db, optionalUser: RequestHandler): Router {
  const r = Router();
  r.use(optionalUser);
  r.get('/', async (req, res) => {
    res.json(await svc.listTournaments(db, { includeDrafts: false, playerId: req.user?.id, isAdmin: req.user?.role === 'admin' }));
  });
  r.get('/:id', async (req, res) => {
    res.json(await svc.getTournament(db, tid(req.params.id), { includeDrafts: req.user?.role === 'admin', playerId: req.user?.id, isAdmin: req.user?.role === 'admin' }));
  });
  return r;
}

/** Player actions; each route requires sign-in. */
export function playerTournamentsRouter(db: Db, signedIn: RequestHandler): Router {
  const r = Router();
  r.post('/:id/registration', signedIn, async (req, res) => {
    res.status(201).json(await svc.register(db, req.user!.id, tid(req.params.id)));
  });
  r.delete('/:id/registration', signedIn, async (req, res) => {
    res.json(await svc.withdraw(db, req.user!.id, tid(req.params.id)));
  });
  return r;
}

/** Admin management. Mount behind requireUser + requireAdmin. */
export function adminTournamentsRouter(db: Db, onChange?: () => void): Router {
  const r = Router();
  r.get('/', async (_req, res) => {
    res.json(await svc.listTournaments(db, { includeDrafts: true, isAdmin: true }));
  });
  r.post('/', async (req, res) => {
    res.status(201).json(await svc.createTournament(db, req.user!.id, parse(createTournamentSchema, req.body)));
  });
  r.patch('/:id', async (req, res) => {
    res.json(await svc.updateTournament(db, req.user!.id, tid(req.params.id), parse(updateTournamentSchema, req.body)));
  });
  const action = (fn: (db: Db, adminId: string, id: string, reason: string) => Promise<unknown>) =>
    (async (req, res) => {
      const { reason } = parse(adminActionSchema, req.body);
      res.json(await fn(db, req.user!.id, tid(req.params.id), reason ?? ''));
      onChange?.();
    }) satisfies RequestHandler;
  r.post('/:id/open', action(svc.openRegistration));
  r.post('/:id/close', action(svc.closeRegistration));
  r.post('/:id/cancel', action(svc.cancelTournament));
  r.post('/:id/bring-forward', action((db, admin, id, reason) => svc.bringForward(db, admin, id, reason)));
  // DELETE with a { reason } body, like the other admin actions.
  r.delete('/:id', action(svc.deleteTournament));
  return r;
}
