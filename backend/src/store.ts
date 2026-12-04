import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { AVATAR_IDS, isAvatar, SEAGULL_FLIGHT_MS, SEAGULL_SHOT_MS, type Avatar, type Claim, type LeaderboardEntry, type Seagull, type SeagullBehavior, type Snapshot, type User } from '../../shared/types.js';

interface GameRow {
  revision: number;
  claim_id: string | null;
  user_id: string | null;
  started_at: number | null;
  last_time: number | null;
  longest_time: number | null;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const userColumns = 'id, username, avatar, number_of_clicks AS numberOfClicks, total_time_claimed AS totalTimeClaimed';

function text(value: SQLOutputValue | undefined): string {
  if (typeof value !== 'string') throw new Error('Expected a text database column.');
  return value;
}

function integer(value: SQLOutputValue | undefined): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw new Error('Expected a safe integer database column.');
  return value;
}

function avatarValue(value: SQLOutputValue | undefined): Avatar {
  if (!isAvatar(value)) throw new Error('Expected a valid avatar database column.');
  return value;
}

export class Store {
  private db: DatabaseSync;

  constructor(filename: string, private now = Date.now, private random = Math.random) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        avatar TEXT NOT NULL DEFAULT 'crab',
        number_of_clicks INTEGER NOT NULL DEFAULT 0,
        total_time_claimed INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id),
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS game (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        revision INTEGER NOT NULL DEFAULT 0,
        claim_id TEXT,
        user_id TEXT REFERENCES users(id),
        started_at INTEGER,
        last_time INTEGER,
        longest_time INTEGER
      );
      INSERT OR IGNORE INTO game (id) VALUES (1);
      CREATE TABLE IF NOT EXISTS seagull (
        id TEXT PRIMARY KEY,
        claim_id TEXT NOT NULL,
        behavior TEXT NOT NULL,
        starts_at INTEGER NOT NULL,
        pecks_at INTEGER NOT NULL,
        shot_at INTEGER
      );
    `);
    const userColumns = this.db.prepare('PRAGMA table_info(users)').all();
    if (!userColumns.some(column => column.name === 'avatar')) {
      this.db.exec("ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT 'crab'");
    }
    this.transaction(() => {
      const game = this.game();
      if (game.claim_id && !this.seagull()) {
        this.scheduleSeagull(game.claim_id, this.now());
        this.db.prepare('UPDATE game SET revision = revision + 1 WHERE id = 1').run();
      }
    });
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  createUser(input: unknown): { user: User; token: string } {
    if (typeof input !== 'string' || !/^[\p{L}\p{N}_ -]{1,24}$/u.test(input.trim())) {
      throw new ApiError(400, 'Username must be 1-24 letters, numbers, spaces, underscores or hyphens.');
    }
    const username = input.trim();
    return this.transaction(() => {
      if (this.db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
        throw new ApiError(409, 'That username is already taken.');
      }
      const avatar = AVATAR_IDS[Math.floor(Math.random() * AVATAR_IDS.length)];
      const user: User = { id: randomUUID(), username, avatar, numberOfClicks: 0, totalTimeClaimed: 0 };
      this.db.prepare('INSERT INTO users (id, username, avatar) VALUES (?, ?, ?)').run(user.id, username, avatar);
      const token = randomBytes(32).toString('hex');
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(this.now());
      this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(hash(token), user.id, this.now() + 30 * 86400_000);
      return { user, token };
    });
  }

  userForToken(token: string | undefined): User | null {
    if (!token) return null;
    const row = this.db.prepare(`
      SELECT ${userColumns} FROM users
      WHERE id = (SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?)
    `).get(hash(token), this.now());
    return row ? {
      id: text(row.id), username: text(row.username),
      avatar: avatarValue(row.avatar),
      numberOfClicks: integer(row.numberOfClicks), totalTimeClaimed: integer(row.totalTimeClaimed),
    } : null;
  }

  private game(): GameRow {
    const row = this.db.prepare('SELECT * FROM game WHERE id = 1').get();
    if (!row) throw new Error('Game state is missing.');
    return {
      revision: integer(row.revision),
      claim_id: row.claim_id === null ? null : text(row.claim_id),
      user_id: row.user_id === null ? null : text(row.user_id),
      started_at: row.started_at === null ? null : integer(row.started_at),
      last_time: row.last_time === null ? null : integer(row.last_time),
      longest_time: row.longest_time === null ? null : integer(row.longest_time),
    };
  }

  private settle(game: GameRow, now: number): void {
    if (game.user_id === null || game.started_at === null) return;
    const elapsed = Math.max(0, now - game.started_at);
    this.db.prepare(`
      UPDATE users SET number_of_clicks = number_of_clicks + 1,
        total_time_claimed = total_time_claimed + ? WHERE id = ?
    `).run(elapsed, game.user_id);
    this.db.prepare(`
      UPDATE game SET last_time = ?, longest_time = MAX(COALESCE(longest_time, 0), ?) WHERE id = 1
    `).run(elapsed, elapsed);
  }

  private seagull(): Seagull | null {
    const row = this.db.prepare('SELECT * FROM seagull').get();
    if (!row) return null;
    const behavior = text(row.behavior);
    if (behavior !== 'dive' && behavior !== 'hover' && behavior !== 'snatch') throw new Error('Invalid seagull behavior.');
    return {
      id: text(row.id), claimId: text(row.claim_id), behavior,
      startsAt: integer(row.starts_at), pecksAt: integer(row.pecks_at),
      shotAt: row.shot_at === null ? null : integer(row.shot_at),
    };
  }

  private scheduleSeagull(claimId: string, after: number): void {
    const behaviors: SeagullBehavior[] = ['dive', 'hover', 'snatch'];
    const behavior = behaviors[Math.floor(this.random() * behaviors.length)];
    const startsAt = after + 2500 + Math.floor(this.random() * 7500);
    this.db.prepare('DELETE FROM seagull').run();
    this.db.prepare('INSERT INTO seagull VALUES (?, ?, ?, ?, ?, NULL)')
      .run(randomUUID(), claimId, behavior, startsAt, startsAt + SEAGULL_FLIGHT_MS[behavior]);
  }

  claim(user: User): Snapshot {
    return this.transaction(() => {
      const now = this.now();
      if (this.game().claim_id !== null) {
        throw new ApiError(409, 'The button is already claimed.');
      }
      const claimId = randomUUID();
      this.db.prepare(`
        UPDATE game SET revision = revision + 1, claim_id = ?, user_id = ?, started_at = ? WHERE id = 1
      `).run(claimId, user.id, now);
      this.scheduleSeagull(claimId, now);
      return this.readSnapshot(now);
    });
  }

  shoot(user: User, seagullId: unknown): Snapshot {
    if (typeof seagullId !== 'string') throw new ApiError(400, 'A seagullId is required.');
    return this.transaction(() => {
      const now = this.now();
      const gull = this.seagull();
      const game = this.game();
      if (!gull || gull.id !== seagullId || gull.claimId !== game.claim_id) {
        throw new ApiError(409, 'That seagull is no longer available.');
      }
      if (game.user_id !== user.id) throw new ApiError(403, 'Only the current claimer can shoot the seagull.');
      if (gull.shotAt !== null || now < gull.startsAt || now >= gull.pecksAt) {
        throw new ApiError(409, 'That seagull is no longer available.');
      }
      this.db.prepare('UPDATE seagull SET shot_at = ? WHERE id = ?').run(now, gull.id);
      this.db.prepare('UPDATE game SET revision = revision + 1 WHERE id = 1').run();
      return this.readSnapshot(now);
    });
  }

  advanceSeagull(): Snapshot | null {
    return this.transaction(() => {
      const now = this.now();
      const gull = this.seagull();
      const game = this.game();
      if (!gull || gull.claimId !== game.claim_id) return null;
      if (gull.shotAt !== null) {
        if (now < gull.shotAt + SEAGULL_SHOT_MS) return null;
        this.scheduleSeagull(gull.claimId, gull.shotAt + SEAGULL_SHOT_MS);
        this.db.prepare('UPDATE game SET revision = revision + 1 WHERE id = 1').run();
      } else {
        if (now < gull.pecksAt) return null;
        this.settle(game, gull.pecksAt);
        this.db.prepare(`
          UPDATE game SET revision = revision + 1, claim_id = NULL, user_id = NULL, started_at = NULL WHERE id = 1
        `).run();
        this.db.prepare('DELETE FROM seagull').run();
      }
      return this.readSnapshot(now);
    });
  }

  private readSnapshot(now: number): Snapshot {
    const game = this.game();
    let claim: Claim | null = null;
    if (game.user_id !== null && game.claim_id !== null && game.started_at !== null) {
      const owner = this.db.prepare('SELECT username, avatar FROM users WHERE id = ?').get(game.user_id);
      if (!owner || typeof owner.username !== 'string') throw new Error('Claim owner is missing.');
      claim = { id: game.claim_id, userId: game.user_id, username: owner.username, avatar: avatarValue(owner.avatar), startedAt: game.started_at };
    }
    const leaderboard = this.db.prepare(`
      SELECT username, avatar, number_of_clicks AS numberOfClicks, total_time_claimed AS totalTimeClaimed
      FROM users ORDER BY total_time_claimed DESC, number_of_clicks DESC, username COLLATE NOCASE, id LIMIT 10
    `).all().map(row => ({
      username: text(row.username), avatar: avatarValue(row.avatar), numberOfClicks: integer(row.numberOfClicks),
      totalTimeClaimed: integer(row.totalTimeClaimed),
    })) satisfies LeaderboardEntry[];
    return {
      revision: game.revision, serverTime: now, claim, seagull: this.seagull(),
      lastTimeClaimed: game.last_time, longestTimeClaimed: game.longest_time, leaderboard,
    };
  }

  snapshot(): Snapshot {
    return this.transaction(() => this.readSnapshot(this.now()));
  }

  close(): void {
    this.db.close();
  }
}
