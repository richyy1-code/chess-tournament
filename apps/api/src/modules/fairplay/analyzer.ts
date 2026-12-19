import { and, asc, eq, isNotNull, isNull, ne } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import { Game } from '@ct/chess-engine';
import { FAIR_PLAY, classify, sideStats, type MoveEval, type Side } from '@ct/fair-play';
import type { Engine, Evaluation } from './engine.ts';

const { games, moves, gameAnalyses, fairPlayReports } = schema;

const MATE = 10_000;

/**
 * Analyses finished tournament games with Stockfish, one at a time, and
 * files a fair-play report for any side whose play looks engine-like.
 * Each game is analysed once (game_analyses has one row per game).
 */
export class FairPlayAnalyzer {
  private db: Db;
  private engine: () => Engine;
  private depth: number;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = new Set<string>();
  private timer?: NodeJS.Timeout;
  private live?: Engine;

  constructor(db: Db, opts: { engine: () => Engine; depth?: number }) {
    this.db = db;
    this.engine = opts.engine;
    this.depth = opts.depth ?? 12;
  }

  /** Queue a game; duplicates and already-analysed games are skipped. */
  enqueue(gameId: string): Promise<void> {
    if (this.pending.has(gameId)) return Promise.resolve();
    this.pending.add(gameId);
    const run = this.queue.then(() => this.analyse(gameId)).finally(() => this.pending.delete(gameId));
    this.queue = run.catch((e) => console.error(`fair play: game ${gameId} failed`, e));
    return run;
  }

  /** Pick up finished games that were never analysed (e.g. after a restart). */
  async backfill(limit = 20) {
    const rows = await this.db.select({ id: games.id }).from(games)
      .leftJoin(gameAnalyses, eq(gameAnalyses.gameId, games.id))
      .where(and(eq(games.status, 'completed'), ne(games.kind, 'friendly'), isNotNull(games.pairingId), isNull(gameAnalyses.gameId)))
      .orderBy(asc(games.endedAt))
      .limit(limit);
    for (const r of rows) void this.enqueue(r.id);
  }

  startLoop(ms = 60_000) {
    void this.backfill();
    this.timer = setInterval(() => void this.backfill().catch((e) => console.error('fair play backfill failed', e)), ms);
    this.timer.unref?.();
  }

  /** Wait until everything queued so far is done (tests). */
  idle() {
    return this.queue;
  }

  stop() {
    clearInterval(this.timer);
    this.live?.close();
    this.live = undefined;
  }

  private async analyse(gameId: string) {
    const [g] = await this.db.select().from(games).where(eq(games.id, gameId));
    if (!g || g.status !== 'completed' || g.kind === 'friendly' || !g.pairingId) return;
    const [done] = await this.db.select({ id: gameAnalyses.gameId }).from(gameAnalyses).where(eq(gameAnalyses.gameId, gameId));
    if (done) return;

    const list = await this.db.select({ uci: moves.uci }).from(moves).where(eq(moves.gameId, gameId)).orderBy(asc(moves.ply));
    let evals: MoveEval[];
    try {
      evals = await this.evaluate(g.startingFen, list.map((m) => m.uci));
    } catch (e) {
      // Record the failure so a broken game isn't retried forever.
      await this.db.insert(gameAnalyses).values({ gameId, depth: this.depth, summary: { error: String(e) } }).onConflictDoNothing();
      throw e;
    }

    const summary = { white: sideStats(evals, 'white'), black: sideStats(evals, 'black') };
    await this.db.transaction(async (tx) => {
      const [inserted] = await tx.insert(gameAnalyses).values({ gameId, depth: this.depth, summary }).onConflictDoNothing().returning();
      if (!inserted) return;
      for (const side of ['white', 'black'] as Side[]) {
        const risk = classify(summary[side]);
        if (!risk) continue;
        const counted = evals.filter((e) => e.side === side && e.ply > FAIR_PLAY.openingPlies);
        await tx.insert(fairPlayReports).values({
          gameId,
          playerId: side === 'white' ? g.whitePlayerId : g.blackPlayerId,
          riskLevel: risk,
          evidence: {
            side,
            depth: this.depth,
            ...summary[side],
            thresholds: FAIR_PLAY[risk],
            moves: counted.map((e) => ({ ply: e.ply, played: e.played, best: e.best, loss: Math.max(0, e.before - e.after) })),
          },
        }).onConflictDoNothing();
      }
    });
  }

  /** Engine evaluations for every move after the opening. */
  private async evaluate(startingFen: string, uci: string[]): Promise<MoveEval[]> {
    this.live ??= this.engine();
    const engine = this.live;
    const game = new Game(startingFen);
    const positions: { fen: string; turn: Side; legal: number; end: Evaluation | null }[] = [];
    const snapshot = () => {
      const end = game.ending();
      // Terminal positions need no engine: the side to move is mated, or it's a draw.
      const endEval = end ? { best: '', score: end.termination === 'checkmate' ? -MATE : 0 } : null;
      let legal = 0;
      for (const d of game.dests().values()) legal += d.length;
      positions.push({ fen: game.fen, turn: game.turn, legal, end: endEval });
    };
    snapshot();
    for (const m of uci) {
      if (!game.moveUci(m)) throw new Error(`illegal stored move ${m}`);
      snapshot();
    }
    const cache = new Map<number, Evaluation>();
    const at = async (i: number) => {
      const p = positions[i];
      if (p.end) return p.end;
      let e = cache.get(i);
      if (!e) {
        e = await engine.evaluate(p.fen, this.depth);
        cache.set(i, e);
      }
      return e;
    };
    const out: MoveEval[] = [];
    for (let i = FAIR_PLAY.openingPlies; i < uci.length; i++) {
      const before = await at(i);
      const after = await at(i + 1);
      out.push({
        ply: i + 1,
        side: positions[i].turn,
        played: uci[i],
        best: before.best,
        before: before.score,
        after: -after.score,
        legalMoves: positions[i].legal,
      });
    }
    return out;
  }
}
