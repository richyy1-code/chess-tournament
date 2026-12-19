import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '@ct/database';
import { adminActionSchema, appealDecisionSchema, appealSchema } from '@ct/validation';
import { DomainError } from '../../lib/errors.ts';
import type { GameHub } from '../games/hub.ts';
import * as svc from './fairplay.service.ts';

function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) throw new DomainError(400, 'invalid', 'Invalid request', r.error.issues);
  return r.data;
}
const uuid = (raw: string | string[], what = 'Report') => {
  const r = z.uuid().safeParse(raw);
  if (!r.success) throw new DomainError(404, 'not_found', `${what} not found`);
  return r.data;
};

/** Admin review. Mount behind requireUser + requireAdmin. */
export function adminFairPlayRouter(db: Db, hub?: GameHub, onChange?: () => void): Router {
  const r = Router();
  r.get('/reports', async (_req, res) => res.json(await svc.listReports(db)));
  r.get('/reports/:id', async (req, res) => res.json(await svc.getReport(db, uuid(req.params.id))));
  r.post('/reports/:id/dismiss', async (req, res) => {
    const { reason } = parse(adminActionSchema, req.body);
    res.json(await svc.dismissReport(db, req.user!.id, uuid(req.params.id), reason));
  });
  r.post('/reports/:id/uphold', async (req, res) => {
    const { reason } = parse(adminActionSchema, req.body);
    res.json(await svc.upholdReport(db, hub, req.user!.id, uuid(req.params.id), reason, onChange));
  });
  r.get('/appeals', async (_req, res) => res.json(await svc.listAppeals(db)));
  r.post('/appeals/:id/decide', async (req, res) => {
    const { grant, reason } = parse(appealDecisionSchema, req.body);
    res.json(await svc.decideAppeal(db, req.user!.id, uuid(req.params.id, 'Appeal'), grant, reason));
  });
  return r;
}

/** A player's own decisions and appeals. Mount behind requireUser. */
export function myFairPlayRouter(db: Db): Router {
  const r = Router();
  r.get('/', async (req, res) => res.json(await svc.myReports(db, req.user!.id)));
  r.post('/:id/appeal', async (req, res) => {
    const { statement } = parse(appealSchema, req.body);
    res.status(201).json(await svc.createAppeal(db, req.user!.id, uuid(req.params.id), statement));
  });
  return r;
}
