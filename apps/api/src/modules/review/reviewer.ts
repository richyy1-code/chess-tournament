import { and, asc, eq } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import { Game, isSacrifice, OpeningBook, epd } from '@ct/chess-engine';
import { OPENINGS } from './openings-data.ts';
import { reviewGame, type PositionEval } from '@ct/fair-play';
import type { Color, GameReview } from '@ct/shared-types';
import { DomainError } from '../../lib/errors.ts';
import type { Engine } from '../fairplay/engine.ts';

const { games, moves, gameReviews, gameNotes } = schema;
const MATE = 10_000;
const FINISHED = ['completed', 'aborted'];

let openings: OpeningBook | null = null;
/** Loaded on first use: a few hundred kilobytes of positions. */
const book = () => (openings ??= new OpeningBook(OPENINGS));

/**
 * Engine reviews of finished games, made when a player asks. Games are
 * analysed one at a time in the background; the page polls for progress.
 */
export class GameReviewer {
  private db: Db;
  private engine: () => Engine;
  private live?: Engine;
  readonly depth: number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(db: Db, opts: { engine: () => Engine; depth?: number }) {
    this.db = db;
    this.engine = opts.engine;
    this.depth = opts.depth ?? 14;
  }

  /** Who may see a game's review and keep notes on it: its players and admins. */
  private async game(gameId: string, user: { id: string; role: string }) {
    const [g] = await this.db.select().from(games).where(eq(games.id, gameId));
    if (!g) throw new DomainError(404, 'not_found', 'Game not found');
    const color: Color | null = g.whitePlayerId === user.id ? 'white' : g.blackPlayerId === user.id ? 'black' : null;
    if (!color && user.role !== 'admin') throw new DomainError(403, 'forbidden', 'Only the players can review this game');
    return g;
  }

  async get(gameId: string, user: { id: string; role: string }): Promise<GameReview> {
    const g = await this.game(gameId, user);
    const list = await this.db.select({ uci: moves.uci, san: moves.san }).from(moves).where(eq(moves.gameId, gameId)).orderBy(asc(moves.ply));
    const [row] = await this.db.select().from(gameReviews).where(eq(gameReviews.gameId, gameId));
    const notes = await this.db.select({ ply: gameNotes.ply, text: gameNotes.text }).from(gameNotes)
      .where(and(eq(gameNotes.gameId, gameId), eq(gameNotes.userId, user.id)));
    const base = { total: list.length + 1, notes: Object.fromEntries(notes.map((n) => [n.ply, n.text])) };
    if (!row) return { ...base, status: 'none', progress: 0, depth: null, moves: null, sides: null };
    if (row.status !== 'ready' || !row.evals) return { ...base, status: row.status, progress: row.progress, depth: row.depth, moves: null, sides: null };
    // Reviews made before second choices were recorded are redone once, so every label is available.
    if (row.evals.some((e) => e.best && !('second' in e))) {
      await this.db.update(gameReviews).set({ status: 'pending', progress: 0, depth: this.depth, updatedAt: new Date() })
        .where(and(eq(gameReviews.gameId, gameId), eq(gameReviews.status, 'ready')));
      void this.enqueue(gameId);
      return { ...base, status: 'pending', progress: 0, depth: this.depth, moves: null, sides: null };
    }
    const firstSide: Color = g.startingFen.split(' ')[1] === 'b' ? 'black' : 'white';
    const sacrifices: boolean[] = [];
    // Book moves: from the first move, for as long as the game stays in known theory.
    const inBook: boolean[] = [];
    let theory = epd(g.startingFen) === epd(new Game().fen); // only games from the usual start
    let opening: { eco: string; name: string } | null = null;
    const walk = new Game(g.startingFen);
    for (const m of list) {
      sacrifices.push(isSacrifice(walk.fen, m.uci));
      walk.moveUci(m.uci);
      theory = theory && book().has(walk.fen);
      inBook.push(theory);
      if (theory) opening = book().name(walk.fen) ?? opening;
    }
    const r = reviewGame(list, row.evals, firstSide, sacrifices, inBook);
    return { ...base, status: 'ready', progress: row.progress, depth: row.depth, moves: r.moves, sides: r.sides, opening };
  }

  /** Ask for a review. Does nothing if one is ready or on the way. */
  async request(gameId: string, user: { id: string; role: string }) {
    const g = await this.game(gameId, user);
    if (!FINISHED.includes(g.status)) throw new DomainError(409, 'not_finished', 'Games can be reviewed once they are over');
    const [row] = await this.db.insert(gameReviews).values({ gameId, depth: this.depth, requestedBy: user.id })
      .onConflictDoNothing().returning();
    if (!row) {
      // Retry a failed review; leave pending/ready ones alone.
      const [retry] = await this.db.update(gameReviews).set({ status: 'pending', progress: 0, updatedAt: new Date() })
        .where(and(eq(gameReviews.gameId, gameId), eq(gameReviews.status, 'failed'))).returning();
      if (!retry) return;
    }
    void this.enqueue(gameId);
  }

  /** Pick up reviews left pending by a restart. */
  async resume() {
    const rows = await this.db.select({ id: gameReviews.gameId }).from(gameReviews).where(eq(gameReviews.status, 'pending'));
    for (const r of rows) void this.enqueue(r.id);
  }

  enqueue(gameId: string): Promise<void> {
    const run = this.queue.then(() => this.analyse(gameId));
    this.queue = run.catch((e) => console.error(`review: game ${gameId} failed`, e));
    return run;
  }

  idle() {
    return this.queue;
  }

  stop() {
    this.live?.close();
    this.live = undefined;
  }

  async setNote(gameId: string, user: { id: string; role: string }, ply: number, text: string) {
    await this.game(gameId, user);
    const count = (await this.db.select({ ply: moves.ply }).from(moves).where(eq(moves.gameId, gameId))).length;
    if (ply > count) throw new DomainError(400, 'invalid', 'No such move');
    if (!text) {
      await this.db.delete(gameNotes).where(and(eq(gameNotes.gameId, gameId), eq(gameNotes.userId, user.id), eq(gameNotes.ply, ply)));
      return;
    }
    await this.db.insert(gameNotes).values({ gameId, userId: user.id, ply, text })
      .onConflictDoUpdate({ target: [gameNotes.gameId, gameNotes.userId, gameNotes.ply], set: { text, updatedAt: new Date() } });
  }

  private async analyse(gameId: string) {
    const [row] = await this.db.select().from(gameReviews).where(eq(gameReviews.gameId, gameId));
    if (!row || row.status !== 'pending') return;
    try {
      const [g] = await this.db.select().from(games).where(eq(games.id, gameId));
      const list = await this.db.select({ uci: moves.uci }).from(moves).where(eq(moves.gameId, gameId)).orderBy(asc(moves.ply));
      this.live ??= this.engine();
      const engine = this.live;
      const chess = new Game(g.startingFen);
      const evals: PositionEval[] = [];
      for (let i = 0; i <= list.length; i++) {
        const end = chess.ending();
        if (end) evals.push({ best: '', bestSan: null, score: end.termination === 'checkmate' ? -MATE : 0 });
        else {
          const e = await engine.evaluate(chess.fen, row.depth, { lines: 2 });
          const probe = new Game(chess.fen);
          evals.push({ best: e.best, score: e.score, second: e.second ?? null, bestSan: probe.moveUci(e.best)?.san ?? null });
        }
        if (i < list.length && !chess.moveUci(list[i].uci)) throw new Error(`illegal stored move ${list[i].uci}`);
        if (i % 8 === 7) await this.db.update(gameReviews).set({ progress: i + 1, updatedAt: new Date() }).where(eq(gameReviews.gameId, gameId));
      }
      await this.db.update(gameReviews).set({ status: 'ready', progress: evals.length, evals, updatedAt: new Date() }).where(eq(gameReviews.gameId, gameId));
    } catch (e) {
      await this.db.update(gameReviews).set({ status: 'failed', updatedAt: new Date() }).where(eq(gameReviews.gameId, gameId));
      throw e;
    }
  }
}
