import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { DomainError } from '../../lib/errors.ts';
import type { GameReviewer } from './reviewer.ts';

const params = z.object({ id: z.uuid() });
const noteParams = z.object({ id: z.uuid(), ply: z.coerce.number().int().min(0).max(2000) });
const noteBody = z.object({ text: z.string().max(2000).transform((s) => s.trim()) }).strict();

/** Game review and notes, under /api/games. Players of the game and admins only. */
export function reviewRouter(reviewer: GameReviewer): Router {
  const r = Router();
  const wrap = (fn: RequestHandler): RequestHandler => async (req, res, next) => {
    try {
      if (!req.user) throw new DomainError(401, 'unauthenticated', 'Sign in first');
      await fn(req, res, next);
    } catch (e) {
      next(e instanceof z.ZodError ? new DomainError(400, 'invalid', 'Invalid request', e.issues) : e);
    }
  };
  r.get('/:id/review', wrap(async (req, res) => {
    const { id } = params.parse(req.params);
    res.json(await reviewer.get(id, req.user!));
  }));
  r.post('/:id/review', wrap(async (req, res) => {
    const { id } = params.parse(req.params);
    await reviewer.request(id, req.user!);
    res.status(202).json(await reviewer.get(id, req.user!));
  }));
  r.put('/:id/notes/:ply', wrap(async (req, res) => {
    const { id, ply } = noteParams.parse(req.params);
    const { text } = noteBody.parse(req.body);
    await reviewer.setNote(id, req.user!, ply, text);
    res.status(204).end();
  }));
  return r;
}
