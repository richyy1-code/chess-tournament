import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '@ct/database';
import { DomainError } from '../../lib/errors.ts';
import { audit } from '../audit/audit.ts';
import { GameError, type GameHub } from './hub.ts';
import type { GameChat } from '../chat/chat.service.ts';
import { abortedTournamentGames, createGame, gamesForPlayer, liveGames, settleAbortedGame, usersByName } from './games.repo.ts';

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

const settle = z.object({ result: z.enum(['1-0', '0-1', '1/2-1/2']) }).strict();

/**
 * Admin: tournament games that ended with no result because both players
 * left (spec §4D), and settling them. A knockout match waits until its
 * aborted game is settled; the runner carries on at once afterwards.
 */
export function adminGamesRouter(db: Db, onChange?: () => void): Router {
  const r = Router();
  r.get('/unsettled', async (_req, res) => {
    res.json(await abortedTournamentGames(db));
  });
  r.post('/:id/result', async (req, res, next) => {
    try {
      const id = z.uuid().safeParse(req.params.id);
      if (!id.success) throw new DomainError(404, 'not_found', 'Game not found');
      const body = settle.safeParse(req.body);
      if (!body.success) throw new DomainError(400, 'invalid', 'Invalid request', body.error.issues);
      const game = await settleAbortedGame(db, id.data, body.data.result);
      await audit(db, req.user!.id, 'game.settle', '', { gameId: game.id, result: body.data.result });
      onChange?.();
      res.json(game);
    } catch (e) {
      next(toDomain(e));
    }
  });
  return r;
}

const devGame = z.object({
  white: z.string().min(1), black: z.string().min(1), minutes: z.number().min(1).max(60).optional(),
  /** Start the clocks this many ms from now instead of at once (tests a game starting with the page open). */
  startInMs: z.int().min(0).max(60_000).optional(),
}).strict();

/**
 * Development only, mounted when DEV_AUTH is on (never in production):
 * start a friendly game between two users so browser tests can play.
 */
export function devGamesRouter(db: Db, hub: GameHub): Router {
  return Router().post('/', async (req, res, next) => {
    try {
      const body = devGame.safeParse(req.body);
      if (!body.success) throw new DomainError(400, 'invalid', 'Invalid request', body.error.issues);
      const { white, black, minutes = 15, startInMs } = body.data;
      const found = await usersByName(db, [white, black]);
      const w = found.find((u) => u.username === white);
      const b = found.find((u) => u.username === black);
      if (!w || !b || white === black) throw new DomainError(404, 'user_not_found', 'Two different signed-in users are needed');
      const secs = Math.round(minutes * 60);
      const game = await createGame(db, { whitePlayerId: w.id, blackPlayerId: b.id, kind: 'friendly', timeControl: { white: secs, black: secs, increment: 0 } });
      if (startInMs) {
        setTimeout(() => void hub.start(game.id).catch((e) => console.error(e)), startInMs);
        res.status(201).json({ id: game.id });
        return;
      }
      res.status(201).json(await hub.start(game.id));
    } catch (e) {
      next(toDomain(e));
    }
  });
}
