import { Router } from 'express';
import { updateProfileSchema } from '@ct/validation';
import type { Db } from '@ct/database';
import { getMe, updateProfile } from './users.service.ts';

/** Routes for the signed-in user. Mount behind requireUser. */
export function meRouter(db: Db): Router {
  const r = Router();
  r.get('/', async (req, res) => {
    res.json(await getMe(db, req.user!.id));
  });
  r.patch('/profile', async (req, res) => {
    const parsed = updateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid', issues: parsed.error.issues });
      return;
    }
    const outcome = await updateProfile(db, req.user!.id, parsed.data);
    if (outcome === 'username_taken') {
      res.status(409).json({ error: 'username_taken' });
      return;
    }
    res.json(await getMe(db, req.user!.id));
  });
  return r;
}
