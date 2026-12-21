import { and, eq } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import {
  Game, canStillMate, flagged, msUntilFlag, remaining, startClock, stopClock, switchClock, type ClockState,
} from '@ct/chess-engine';
import { reconnectSecondsFor, type Color, type GameResult, type GameTermination, type GameView } from '@ct/shared-types';
import { loadGame, inProgressGameIds, type GameRow } from './games.repo.ts';

const { games, moves } = schema;

export interface HubEvents {
  /** Broadcast a new state to everyone watching the game. */
  publish(view: GameView): void;
  /** Called once when a game ends (the tournament runner advances on it). */
  finished?(view: GameView): void;
}

export class GameError extends Error {
  code: string;
  constructor(code: string, message?: string) {
    super(message ?? code);
    this.code = code;
  }
}

interface Live {
  row: GameRow;
  white: { id: string; username: string };
  black: { id: string; username: string };
  chess: Game;
  uci: string[];
  san: string[];
  clock: ClockState;
  flagTimer?: NodeJS.Timeout;
  connections: Record<Color, number>;
  disconnect: { color: Color; deadline: number; timer: NodeJS.Timeout } | null;
  /** Pending draw offer (in memory; a server restart clears it). */
  drawOffer: Color | null;
  /** Move count when each side last offered, so a declined offer can't be repeated before moving. */
  lastOffer: Record<Color, number>;
  /** Sockets watching who aren't playing (spectators and admins). */
  watchers: number;
}

/**
 * The authoritative game server (spec §5). One in-memory copy per active
 * game, persisted on every change; every operation on a game runs one at a
 * time. Single process for now; a Redis adapter and game ownership come
 * with scaling work.
 */
export class GameHub {
  private live = new Map<string, Live>();
  private queues = new Map<string, Promise<unknown>>();
  private db: Db;
  private events: HubEvents;
  private now: () => number;
  /** Fixed reconnection window (tests); otherwise it follows the game's time control. */
  private reconnectMs?: number;

  constructor(db: Db, events: HubEvents, opts: { now?: () => number; reconnectMs?: number } = {}) {
    this.db = db;
    this.events = events;
    this.now = opts.now ?? Date.now;
    this.reconnectMs = opts.reconnectMs;
  }

  /** 2 minutes to come back in games of 5 minutes or more, 1 minute in faster ones. */
  private windowMs(l: Live) {
    return this.reconnectMs ?? reconnectSecondsFor(l.row.timeControl) * 1000;
  }

  /** Run `fn` after every earlier operation on the same game. */
  private serial<T>(gameId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.queues.get(gameId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const tail = next.catch(() => {});
    this.queues.set(gameId, tail);
    void tail.then(() => {
      if (this.queues.get(gameId) === tail) this.queues.delete(gameId);
    });
    return next;
  }

  private async get(gameId: string): Promise<Live> {
    const cached = this.live.get(gameId);
    if (cached) return cached;
    const loaded = await loadGame(this.db, gameId);
    if (!loaded) throw new GameError('not_found', 'Game not found');
    const chess = new Game(loaded.game.startingFen);
    for (const m of loaded.moves) {
      if (!chess.moveUci(m.uci)) throw new Error(`Corrupt move history in game ${gameId} at ply ${m.ply}`);
    }
    const g = loaded.game;
    const l: Live = {
      row: g,
      white: { id: g.whitePlayerId, username: loaded.whiteName },
      black: { id: g.blackPlayerId, username: loaded.blackName },
      chess,
      uci: loaded.moves.map((m) => m.uci),
      san: loaded.moves.map((m) => m.san),
      clock: {
        whiteMs: g.whiteMs,
        blackMs: g.blackMs,
        active: g.activeColor,
        runningSince: g.status === 'in_progress' && g.lastTransitionAt ? g.lastTransitionAt.getTime() : null,
      },
      connections: { white: 0, black: 0 },
      disconnect: null,
      drawOffer: null,
      lastOffer: { white: -1, black: -1 },
      watchers: 0,
    };
    this.live.set(gameId, l);
    if (g.status === 'in_progress') this.armFlag(l);
    return l;
  }

  view(l: Live): GameView {
    return {
      id: l.row.id,
      kind: l.row.kind,
      white: l.white,
      black: l.black,
      startingFen: l.row.startingFen,
      fen: l.chess.fen,
      moves: [...l.uci],
      san: [...l.san],
      status: l.row.status,
      result: l.row.result,
      termination: l.row.termination,
      clock: { ...l.clock },
      disconnected: l.disconnect ? { color: l.disconnect.color, deadline: l.disconnect.deadline } : null,
      drawOffer: l.drawOffer,
      watchers: l.watchers,
      serverNow: this.now(),
    };
  }

  colorOf(l: Live, userId: string | null): Color | null {
    if (!userId) return null;
    return l.white.id === userId ? 'white' : l.black.id === userId ? 'black' : null;
  }

  /**
   * Tournament games are public to watch, signed in or not. Friendly test
   * games are only for their two players and admins.
   */
  private assertCanWatch(l: Live, color: Color | null, isAdmin: boolean) {
    if (!color && !isAdmin && l.row.kind === 'friendly') throw new GameError('forbidden', 'You are not playing in this game');
  }

  // ---------- lifecycle ----------

  /** Start the clocks (at the scheduled time for tournament games). */
  start(gameId: string): Promise<GameView> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      if (l.row.status !== 'scheduled') throw new GameError('invalid_status', `Game is ${l.row.status}`);
      const now = this.now();
      l.clock = startClock({ white: l.row.whiteMs, black: l.row.blackMs }, now);
      const [row] = await this.db.update(games).set({
        status: 'in_progress', startedAt: new Date(now), lastTransitionAt: new Date(now), activeColor: 'white',
      }).where(eq(games.id, gameId)).returning();
      l.row = row;
      this.armFlag(l);
      // Anyone not connected at the start gets the reconnection window too.
      for (const c of ['white', 'black'] as const) if (l.connections[c] === 0 && !l.disconnect) this.startDisconnect(l, c);
      return this.broadcast(l);
    });
  }

  /** Reload every in-progress game after a restart and re-arm its timers. */
  async recover(): Promise<number> {
    const ids = await inProgressGameIds(this.db);
    for (const id of ids) {
      await this.serial(id, async () => {
        const l = await this.get(id);
        if (flagged(l.clock, this.now())) {
          await this.finishOnTime(l);
          return;
        }
        // Nobody is connected yet: everyone gets a fresh reconnection window.
        this.startDisconnect(l, 'white');
        this.startDisconnect(l, 'black');
      });
    }
    return ids.length;
  }

  // ---------- connections ----------

  /** Current state for someone allowed to see the game, without counting a connection. */
  snapshot(gameId: string, userId: string | null, isAdmin: boolean): Promise<{ view: GameView; color: Color | null }> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      const color = this.colorOf(l, userId);
      this.assertCanWatch(l, color, isAdmin);
      return { view: this.view(l), color };
    });
  }

  /** A socket for `userId` started watching. Returns their colour (null for admins/spectators). */
  join(gameId: string, userId: string | null, isAdmin: boolean): Promise<{ view: GameView; color: Color | null }> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      const color = this.colorOf(l, userId);
      this.assertCanWatch(l, color, isAdmin);
      if (!color) {
        l.watchers++;
        if (l.row.status === 'in_progress') this.broadcast(l);
      } else {
        l.connections[color]++;
        if (l.disconnect?.color === color) {
          clearTimeout(l.disconnect.timer);
          l.disconnect = null;
          // The other player may still be away.
          const other: Color = color === 'white' ? 'black' : 'white';
          if (l.row.status === 'in_progress' && l.connections[other] === 0) this.startDisconnect(l, other);
          this.broadcast(l);
        }
      }
      return { view: this.view(l), color };
    });
  }

  /** A player's socket went away. The last one starts the reconnection window (spec §4D). */
  leave(gameId: string, userId: string | null): Promise<void> {
    return this.serial(gameId, async () => {
      const l = this.live.get(gameId);
      if (!l) return;
      const color = this.colorOf(l, userId);
      if (!color) {
        l.watchers = Math.max(0, l.watchers - 1);
        if (l.row.status === 'in_progress') this.broadcast(l);
        return;
      }
      l.connections[color] = Math.max(0, l.connections[color] - 1);
      if (l.connections[color] === 0 && l.row.status === 'in_progress' && !l.disconnect) {
        this.startDisconnect(l, color);
        this.broadcast(l);
      }
    });
  }

  private startDisconnect(l: Live, color: Color) {
    if (l.disconnect) return;
    const ms = this.windowMs(l);
    const deadline = this.now() + ms;
    const timer = setTimeout(() => {
      void this.serial(l.row.id, () => this.abandon(l, color)).catch((e) => console.error('abandon failed', e));
    }, ms);
    timer.unref?.();
    l.disconnect = { color, deadline, timer };
  }

  private async abandon(l: Live, color: Color) {
    if (l.row.status !== 'in_progress' || l.disconnect?.color !== color || l.connections[color] > 0) return;
    l.disconnect = null;
    const other: Color = color === 'white' ? 'black' : 'white';
    if (l.connections[other] === 0) {
      // Both players gone: no winner; an administrator decides (spec §4D).
      await this.finish(l, '*', 'abandoned', 'aborted');
      return;
    }
    await this.finish(l, color === 'white' ? '0-1' : '1-0', 'abandoned');
  }

  // ---------- moves ----------

  move(gameId: string, userId: string, ply: number, uci: string): Promise<GameView> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      if (l.row.status !== 'in_progress') throw new GameError('not_in_progress', 'The game is not in progress');
      const color = this.colorOf(l, userId);
      if (!color) throw new GameError('forbidden', 'You are not playing in this game');
      // Resubmitting the move that was just accepted is harmless: return the current state.
      if (ply === l.uci.length - 1 && l.uci[ply] === uci && l.clock.active !== color) return this.view(l);
      if (ply !== l.uci.length) throw new GameError('stale', 'That position is out of date');
      if (l.clock.active !== color) throw new GameError('not_your_turn', 'It is not your turn');

      const now = this.now();
      const inc = l.row.timeControl.increment * 1000;
      const clock = switchClock(l.clock, now, inc);
      if (!clock) {
        await this.finishOnTime(l);
        throw new GameError('flagged', 'Your time ran out');
      }
      const san = l.chess.moveUci(uci)?.san;
      if (!san) throw new GameError('illegal', 'Illegal move');

      try {
        await this.db.transaction(async (tx) => {
          await tx.insert(moves).values({
            gameId, ply: ply + 1, uci, san, fenAfter: l.chess.fen, whiteMs: clock.whiteMs, blackMs: clock.blackMs, playedAt: new Date(now),
          });
          await tx.update(games).set({
            whiteMs: clock.whiteMs, blackMs: clock.blackMs, activeColor: clock.active, lastTransitionAt: new Date(now),
          }).where(and(eq(games.id, gameId), eq(games.status, 'in_progress')));
        });
      } catch (e) {
        l.chess.undo();
        throw e;
      }
      l.uci.push(uci);
      l.san.push(san);
      // Moving instead of answering declines the opponent's offer; your own offer stands.
      if (l.drawOffer && l.drawOffer !== color) l.drawOffer = null;
      l.clock = clock;
      l.row = { ...l.row, whiteMs: clock.whiteMs, blackMs: clock.blackMs, activeColor: clock.active, lastTransitionAt: new Date(now) };

      const end = l.chess.ending();
      if (end) return this.finish(l, end.result, end.termination);
      this.armFlag(l);
      return this.broadcast(l);
    });
  }

  resign(gameId: string, userId: string): Promise<GameView> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      if (l.row.status !== 'in_progress') throw new GameError('not_in_progress', 'The game is not in progress');
      const color = this.colorOf(l, userId);
      if (!color) throw new GameError('forbidden', 'You are not playing in this game');
      return this.finish(l, color === 'white' ? '0-1' : '1-0', 'resignation');
    });
  }

  /** An admin decision ends a live game against `loserId` (e.g. a disqualification). */
  forfeit(gameId: string, loserId: string): Promise<GameView> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      if (l.row.status !== 'in_progress') throw new GameError('not_in_progress', 'The game is not in progress');
      const color = this.colorOf(l, loserId);
      if (!color) throw new GameError('forbidden', 'That player is not in this game');
      return this.finish(l, color === 'white' ? '0-1' : '1-0', 'admin_decision');
    });
  }

  /** Stop a live game with no result (its tournament was cancelled). */
  abort(gameId: string): Promise<GameView> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      if (l.row.status !== 'in_progress') throw new GameError('not_in_progress', 'The game is not in progress');
      return this.finish(l, '*', 'admin_decision', 'aborted');
    });
  }

  /**
   * Offer a draw. If the opponent's offer is pending, this accepts it. A side
   * can offer once per move it makes, so a declined offer can't be spammed.
   */
  offerDraw(gameId: string, userId: string): Promise<GameView> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      const color = this.player(l, userId);
      if (l.drawOffer && l.drawOffer !== color) return this.finish(l, '1/2-1/2', 'draw_agreement');
      if (l.drawOffer === color) throw new GameError('already_offered', 'You already offered a draw');
      if (l.lastOffer[color] === l.uci.length) throw new GameError('offer_limit', 'Make a move before offering again');
      l.drawOffer = color;
      l.lastOffer[color] = l.uci.length;
      return this.broadcast(l);
    });
  }

  /** Accept or decline the opponent's pending draw offer. */
  respondDraw(gameId: string, userId: string, accept: boolean): Promise<GameView> {
    return this.serial(gameId, async () => {
      const l = await this.get(gameId);
      const color = this.player(l, userId);
      if (!l.drawOffer || l.drawOffer === color) throw new GameError('no_offer', 'There is no draw offer to answer');
      if (accept) return this.finish(l, '1/2-1/2', 'draw_agreement');
      l.drawOffer = null;
      return this.broadcast(l);
    });
  }

  private player(l: Live, userId: string): Color {
    if (l.row.status !== 'in_progress') throw new GameError('not_in_progress', 'The game is not in progress');
    const color = this.colorOf(l, userId);
    if (!color) throw new GameError('forbidden', 'You are not playing in this game');
    return color;
  }

  // ---------- endings ----------

  private armFlag(l: Live) {
    clearTimeout(l.flagTimer);
    const ms = msUntilFlag(l.clock, this.now());
    if (!Number.isFinite(ms)) return;
    l.flagTimer = setTimeout(() => {
      void this.serial(l.row.id, async () => {
        if (l.row.status === 'in_progress' && flagged(l.clock, this.now())) await this.finishOnTime(l);
        else if (l.row.status === 'in_progress') this.armFlag(l);
      }).catch((e) => console.error('flag check failed', e));
    }, ms + 5);
    l.flagTimer.unref?.();
  }

  /** The server decides time-outs (spec §4A). */
  /** Out of time: the opponent wins, unless they couldn't possibly checkmate (then it's a draw). */
  private finishOnTime(l: Live) {
    const winner: Color = l.clock.active === 'white' ? 'black' : 'white';
    if (!canStillMate(l.chess.fen, winner)) return this.finish(l, '1/2-1/2', 'timeout');
    return this.finish(l, winner === 'white' ? '1-0' : '0-1', 'timeout');
  }

  private async finish(l: Live, result: GameResult, termination: GameTermination, status: 'completed' | 'aborted' = 'completed') {
    const now = this.now();
    clearTimeout(l.flagTimer);
    if (l.disconnect) clearTimeout(l.disconnect.timer);
    l.disconnect = null;
    l.drawOffer = null;
    l.clock = stopClock(l.clock, now);
    // A flag can't leave negative time on the record.
    const r = remaining(l.clock, now);
    l.chess.setHeader('White', l.white.username);
    l.chess.setHeader('Black', l.black.username);
    l.chess.setHeader('Result', result);
    l.chess.setHeader('Termination', termination);
    if (l.row.startedAt) l.chess.setHeader('Date', l.row.startedAt.toISOString().slice(0, 10).replace(/-/g, '.'));
    const tc = l.row.timeControl;
    l.chess.setHeader('TimeControl', `${tc.white}+${tc.increment}`);
    const [row] = await this.db.update(games).set({
      status, result, termination, finalFen: l.chess.fen, pgn: l.chess.pgn(),
      whiteMs: r.white, blackMs: r.black, endedAt: new Date(now),
    }).where(eq(games.id, l.row.id)).returning();
    l.row = row;
    const view = this.broadcast(l);
    this.events.finished?.(view);
    // Keep finished games around briefly so late joiners see the result, then drop them.
    setTimeout(() => this.live.delete(l.row.id), 60_000).unref?.();
    return view;
  }

  private broadcast(l: Live): GameView {
    const v = this.view(l);
    this.events.publish(v);
    return v;
  }

  /** Stop all timers (tests and shutdown). */
  close() {
    for (const l of this.live.values()) {
      clearTimeout(l.flagTimer);
      if (l.disconnect) clearTimeout(l.disconnect.timer);
    }
    this.live.clear();
  }
}
