import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/**
 * Phase 7 storage: raid history and world-event counters.
 *
 * Only confirmed RCON lines reach these functions. A repeated event id is
 * ignored, so a replayed console line never doubles a counter.
 */

const numberOrNull = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const textOrNull = (value, max = 100) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

export function insertRaidHistory(event, now = Date.now()) {
  const payload = event.payload ?? {};
  const damage = numberOrNull(payload.damage);
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO ucord_raid_history (
         id, guild_id, server_id, event_id, player_name, target_name, damage,
         structure, grid, owner_online, occurred_at, received_at, payload
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      uniqueId('urh'),
      String(event.guildId),
      event.serverId ?? null,
      String(event.eventId),
      textOrNull(event.playerName),
      textOrNull(event.targetPlayerName),
      damage,
      textOrNull(payload.structure),
      textOrNull(payload.grid, 40),
      payload.ownerOnline === true ? 1 : payload.ownerOnline === false ? 0 : null,
      Number(event.occurredAt) || now,
      now,
      JSON.stringify(payload),
    );
  return Number(info.changes ?? 0) > 0;
}

export function listRaidHistory(guildId, limit = 5) {
  return getDb()
    .prepare('SELECT * FROM ucord_raid_history WHERE guild_id = ? ORDER BY occurred_at DESC LIMIT ?')
    .all(String(guildId), Math.max(1, Math.min(50, Number(limit) || 5)));
}

export function countRaidHistory(guildId, since = null) {
  const row = since
    ? getDb()
        .prepare('SELECT COUNT(*) AS count FROM ucord_raid_history WHERE guild_id = ? AND occurred_at >= ?')
        .get(String(guildId), Number(since))
    : getDb().prepare('SELECT COUNT(*) AS count FROM ucord_raid_history WHERE guild_id = ?').get(String(guildId));
  return Number(row?.count ?? 0);
}

export function insertWorldEvent(event, now = Date.now()) {
  const payload = event.payload ?? {};
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO ucord_world_events (
         id, guild_id, server_id, event_id, subject, occurred_at, received_at, payload
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      uniqueId('uwe'),
      String(event.guildId),
      event.serverId ?? null,
      String(event.eventId),
      textOrNull(payload.subject) ?? textOrNull(event.payload?.raw, 100),
      Number(event.occurredAt) || now,
      now,
      JSON.stringify(payload),
    );
  return Number(info.changes ?? 0) > 0;
}

/** World-event counters per subject, for one guild or one Rust server. */
export function worldEventCounts(guildId, { since = null, serverId = null } = {}) {
  const clauses = ['guild_id = ?'];
  const params = [String(guildId)];
  if (serverId) {
    clauses.push('server_id = ?');
    params.push(String(serverId));
  }
  if (since) {
    clauses.push('occurred_at >= ?');
    params.push(Number(since));
  }

  const rows = getDb()
    .prepare(
      `SELECT subject, COUNT(*) AS count, MAX(occurred_at) AS last_at
         FROM ucord_world_events
        WHERE ${clauses.join(' AND ')}
        GROUP BY subject
        ORDER BY count DESC, subject ASC`,
    )
    .all(...params);

  const subjects = rows.map((row) => ({
    subject: row.subject || 'unidentified',
    count: Number(row.count ?? 0),
    lastAt: row.last_at == null ? null : Number(row.last_at),
  }));
  return {
    total: subjects.reduce((sum, row) => sum + row.count, 0),
    subjects,
  };
}
