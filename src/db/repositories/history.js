import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/**
 * History storage.
 *
 * Every row is a snapshot: a finished wipe, an event win or a personal
 * milestone. Raw kills and trades are never written here. The gamertag and
 * clan tag are copied at write time, so a later rename does not rewrite the
 * past.
 */

export const HISTORY_CATEGORIES = Object.freeze(['wipe', 'leaderboard', 'event', 'jackpot', 'milestone']);

function toRow(entry) {
  const now = Date.now();
  return {
    id: entry.id ?? uniqueId('hist'),
    guild_id: String(entry.guildId),
    category: String(entry.category),
    kind: String(entry.kind),
    user_id: entry.userId ? String(entry.userId) : null,
    clan_id: entry.clanId ? String(entry.clanId) : null,
    gamertag: entry.gamertag ? String(entry.gamertag).slice(0, 64) : null,
    clan_tag: entry.clanTag ? String(entry.clanTag).slice(0, 16) : null,
    title: String(entry.title ?? '').slice(0, 200),
    summary: String(entry.summary ?? '').slice(0, 900),
    value: entry.value == null ? null : String(entry.value).slice(0, 64),
    occurred_at: Math.trunc(Number(entry.occurredAt) || now),
    created_at: now,
    metadata: entry.metadata ? JSON.stringify(entry.metadata).slice(0, 2000) : null,
  };
}

export function insertHistoryEntry(entry) {
  const row = toRow(entry);
  getDb()
    .prepare(
      `INSERT INTO history_entries
         (id, guild_id, category, kind, user_id, clan_id, gamertag, clan_tag, title, summary, value, occurred_at, created_at, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id,
      row.guild_id,
      row.category,
      row.kind,
      row.user_id,
      row.clan_id,
      row.gamertag,
      row.clan_tag,
      row.title,
      row.summary,
      row.value,
      row.occurred_at,
      row.created_at,
      row.metadata,
    );
  return { ...entry, id: row.id, occurredAt: row.occurred_at, createdAt: row.created_at };
}

function buildFilter({ guildId, userId = null, categories = [], since = null, search = null }) {
  const where = ['guild_id = ?'];
  const params = [String(guildId)];
  if (userId) {
    where.push('user_id = ?');
    params.push(String(userId));
  }
  const list = (categories ?? []).filter((entry) => HISTORY_CATEGORIES.includes(entry));
  if (list.length > 0) {
    where.push(`category IN (${list.map(() => '?').join(', ')})`);
    params.push(...list);
  }
  if (since) {
    where.push('occurred_at >= ?');
    params.push(Math.trunc(Number(since)));
  }
  if (search) {
    where.push('(title LIKE ? OR summary LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  return { sql: where.join(' AND '), params };
}

function hydrate(row) {
  if (!row) return null;
  let metadata = null;
  if (row.metadata) {
    try {
      metadata = JSON.parse(row.metadata);
    } catch {
      metadata = null;
    }
  }
  return {
    id: row.id,
    guildId: row.guild_id,
    category: row.category,
    kind: row.kind,
    userId: row.user_id,
    clanId: row.clan_id,
    gamertag: row.gamertag,
    clanTag: row.clan_tag,
    title: row.title,
    summary: row.summary,
    value: row.value,
    occurredAt: Number(row.occurred_at) || 0,
    createdAt: Number(row.created_at) || 0,
    metadata,
  };
}

export function countHistoryEntries(filter = {}) {
  const { sql, params } = buildFilter(filter);
  const row = getDb().prepare(`SELECT COUNT(*) AS count FROM history_entries WHERE ${sql}`).get(...params);
  return Number(row?.count) || 0;
}

export function listHistoryEntries({ limit = 6, offset = 0, ...filter } = {}) {
  const { sql, params } = buildFilter(filter);
  const rows = getDb()
    .prepare(
      `SELECT * FROM history_entries WHERE ${sql}
       ORDER BY occurred_at DESC, created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .all(...params, Math.max(1, Math.min(100, Math.trunc(Number(limit) || 6))), Math.max(0, Math.trunc(Number(offset) || 0)));
  return rows.map(hydrate);
}

/** True when this kind of record already exists, so a milestone is saved once. */
export function hasHistoryEntry({ guildId, userId, kind, since = 0 }) {
  const row = getDb()
    .prepare(
      'SELECT 1 AS found FROM history_entries WHERE guild_id = ? AND user_id = ? AND kind = ? AND occurred_at >= ? LIMIT 1',
    )
    .get(String(guildId), String(userId), String(kind), Math.trunc(Number(since) || 0));
  return Boolean(row);
}

/** One card of numbers for a player. Missing values return 0, never null. */
export function personalHistorySummary({ guildId, userId, since = 0 }) {
  const row = getDb()
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN kind IN ('jackpot_win', 'war_win', 'event_win') THEN 1 ELSE 0 END), 0) AS event_wins,
         COALESCE(SUM(CASE WHEN kind = 'wipe_podium' THEN 1 ELSE 0 END), 0) AS podiums,
         MAX(CASE WHEN kind = 'astro_score' THEN CAST(value AS INTEGER) END) AS peak_astro,
         MAX(CASE WHEN kind = 'streak' THEN CAST(value AS INTEGER) END) AS best_streak
       FROM history_entries
       WHERE guild_id = ? AND user_id = ? AND occurred_at >= ?`,
    )
    .get(String(guildId), String(userId), Math.trunc(Number(since) || 0));

  return {
    eventWins: Number(row?.event_wins) || 0,
    podiums: Number(row?.podiums) || 0,
    peakAstroScore: Number(row?.peak_astro) || 0,
    bestStreak: Number(row?.best_streak) || 0,
  };
}

/** Total player kills in this server, used by the wipe snapshot. */
export function serverKillTotal(guildId) {
  const row = getDb().prepare('SELECT COALESCE(SUM(kills), 0) AS kills FROM players WHERE guild_id = ?').get(String(guildId));
  return Number(row?.kills) || 0;
}

/** Drops rows outside the rolling window. */
export function purgeHistoryBefore(cutoff) {
  const info = getDb().prepare('DELETE FROM history_entries WHERE created_at < ?').run(Math.trunc(Number(cutoff) || 0));
  return Number(info.changes) || 0;
}
