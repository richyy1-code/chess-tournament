import { desc, eq } from 'drizzle-orm';
import { schema, type Db } from '@ct/database';
import { CHAT_MAX_LENGTH, type ChatMessage, type ChatRole, type Color } from '@ct/shared-types';
import { GameError } from '../games/hub.ts';

const { gameMessages, users } = schema;

/**
 * Chat in a game. Anyone signed in who can watch the game can post, and
 * everyone in the game, players included, sees every message as it's sent.
 * Messages are stored, so admins can review them for hints (Richie, 2026-12-23).
 */
export class GameChat {
  private db: Db;
  private now: () => number;
  /** userId → timestamps of recent messages, for rate limiting. */
  private recent = new Map<string, number[]>();

  constructor(db: Db, opts: { now?: () => number } = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
  }

  static roleFor(color: Color | null, isAdmin: boolean): ChatRole {
    return color ?? (isAdmin ? 'admin' : 'spectator');
  }

  async post(gameId: string, user: { id: string; username: string }, role: ChatRole, raw: string): Promise<ChatMessage> {
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) throw new GameError('invalid', 'Write something first');
    if (text.length > CHAT_MAX_LENGTH) throw new GameError('invalid', `Keep it under ${CHAT_MAX_LENGTH} characters`);
    this.rateLimit(user.id);
    const [row] = await this.db.insert(gameMessages).values({ gameId, userId: user.id, role, text }).returning();
    return { id: row.id, gameId, userId: user.id, username: user.username, role, text, at: row.createdAt.toISOString() };
  }

  /** The last `limit` messages, oldest first. */
  async history(gameId: string, limit = 100): Promise<ChatMessage[]> {
    const rows = await this.db.select({
      id: gameMessages.id, userId: gameMessages.userId, username: users.username, role: gameMessages.role, text: gameMessages.text, at: gameMessages.createdAt,
    }).from(gameMessages)
      .innerJoin(users, eq(users.id, gameMessages.userId))
      .where(eq(gameMessages.gameId, gameId))
      .orderBy(desc(gameMessages.createdAt))
      .limit(limit);
    return rows.reverse().map((r) => ({ ...r, gameId, at: r.at.toISOString() }));
  }

  /** At most 5 messages in 10 seconds, and one a second. */
  private rateLimit(userId: string) {
    const now = this.now();
    const list = (this.recent.get(userId) ?? []).filter((t) => now - t < 10_000);
    if (list.length >= 5 || (list.length && now - list[list.length - 1] < 1000)) {
      throw new GameError('rate_limited', 'Slow down a little');
    }
    list.push(now);
    this.recent.set(userId, list);
    if (this.recent.size > 10_000) this.recent.clear();
  }
}

