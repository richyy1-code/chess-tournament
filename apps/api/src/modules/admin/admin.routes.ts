import { Router } from 'express';

/** Admin-only routes. Mount behind requireUser + requireAdmin. Tournament management lands in milestone 3. */
export function adminRouter(): Router {
  const r = Router();
  r.get('/whoami', (req, res) => {
    res.json({ id: req.user!.id, role: req.user!.role });
  });
  return r;
}
