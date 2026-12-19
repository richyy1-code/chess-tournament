import { Router } from 'express';
import { z } from 'zod';
import { RULES } from '@ct/shared-types';
import type { Db } from '@ct/database';
import { DomainError } from '../../lib/errors.ts';
import { audit } from '../audit/audit.ts';
import { GameError, type GameHub } from './hub.ts';
import type { GameChat } from '../chat/chat.service.ts';
import { createGame, gamesForPlayer, liveGames, usersByName } from './games.repo.ts';

const toDomain = (e: unknown) => {
  if (e instanceof GameError) {
    const status = e.code === 'not_found' ? 404 : e.code === 'forbidden' ? 403 : 409;
    return new DomainError(status, e.code, e.message);
  }
  return e;
};

/** Game reads. Mount behind optionalUser: tournament games are public to watch. */
export function gamesRouter(hub: GameHub, chat?: GameChat): Router {
  const r = Router();
  r.get('/:id/chat', async (req, res, next) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success || !chat) return next(new DomainError(404, 'not_found', 'Game not found'));
    try {
      const { view, color } = await hub.snapshot(id.data, req.user?.id ?? null, req.user?.role === 'admin');
      res.json(await chat.history(id.data, { color, live: view.status === 'in_progress' }));
    } catch (e) {
      next(toDomain(e));
    }
  });
  r.get('/:id', async (req, res, next) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) return next(new DomainError(404, 'not_found', 'Game not found'));
    try {
      res.json(await hub.snapshot(id.data, req.user?.id ?? null, req.user?.role === 'admin'));
    } catch (e) {
      next(toDomain(e));
    }
  });
  return r;
}

/** GET /live: tournament games in progress. Public. */
export function liveGamesRoute(db: Db) {
  return Router().get('/live', async (_req, res) => {
    res.json(await liveGames(db));
  });
}

export function myGamesRoute(db: Db) {
  return Router().get('/', async (req, res) => {
    res.json(await gamesForPlayer(db, req.user!.id));
  });
}

const testGame = z.object({
  white: z.string().min(1),
  black: z.string().min(1),
  /** Minutes per side; defaults to the standard 15+0. */
  minutes: z.number().min(1).max(60).optional(),
  reason: z.string().trim().min(3).max(500),
}).strict();

/**
 * Admin: start a friendly game between two users right away. Useful for
 * testing play before the scheduler (milestone 6) starts tournament games.
 */
export function adminGamesRouter(db: Db, hub: GameHub): Router {
  const r = Router();
  r.post('/', async (req, res, next) => {
    try {
      const body = testGame.safeParse(req.body);
      if (!body.success) throw new DomainError(400, 'invalid', 'Invalid request', body.error.issues);
      const { white, black, minutes, reason } = body.data;
      if (white === black) throw new DomainError(400, 'invalid', 'Pick two different players');
      const found = await usersByName(db, [white, black]);
      const w = found.find((u) => u.username === white);
      const b = found.find((u) => u.username === black);
      if (!w || !b) throw new DomainError(404, 'user_not_found', 'Both players need an account (they must have signed in once)');
      const secs = minutes ? Math.round(minutes * 60) : RULES.standard.white;
      const game = await createGame(db, { whitePlayerId: w.id, blackPlayerId: b.id, kind: 'friendly', timeControl: { white: secs, black: secs, increment: 0 } });
      await audit(db, req.user!.id, 'game.create_friendly', reason, { gameId: game.id, white, black, secs });
      res.status(201).json(await hub.start(game.id));
    } catch (e) {
      next(toDomain(e));
    }
  });
  return r;
}
