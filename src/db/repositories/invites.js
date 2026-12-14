import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/** Invite snapshot: code -> uses, kept between joins to find the used invite. */
export function inviteSnapshot(guildId) {
  try {
    const rows = getDb().prepare('SELECT code, uses FROM invite_snapshots WHERE guild_id = ?').all(String(guildId));
    return new Map(rows.map((row) => [String(row.code), Number(row.uses) || 0]));
  } catch {
    return new Map();
  }
}

export function saveInviteSnapshot(guildId, entries) {
  const db = getDb();
  const now = Date.now();
  const keep = new Set();
  const upsert = db.prepare(
    `INSERT INTO invite_snapshots (guild_id, code, uses, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(guild_id, code) DO UPDATE SET uses = excluded.uses, updated_at = excluded.updated_at`,
  );
  for (const [code, uses] of entries) {
    if (!code) continue;
    keep.add(String(code));
    upsert.run(String(guildId), String(code), Math.max(0, Number(uses) || 0), now);
  }
  // Deleted invites must leave the map, or a later reuse of the code looks new.
  const existing = db.prepare('SELECT code FROM invite_snapshots WHERE guild_id = ?').all(String(guildId));
  const remove = db.prepare('DELETE FROM invite_snapshots WHERE guild_id = ? AND code = ?');
  for (const row of existing) {
    if (!keep.has(String(row.code))) remove.run(String(guildId), String(row.code));
  }
}

export function recordInviteJoin({ guildId, userId, inviterId = null, code = null, now = Date.now() }) {
  const id = uniqueId('invite');
  getDb()
    .prepare('INSERT INTO invite_joins (id, guild_id, user_id, inviter_id, code, joined_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, String(guildId), String(userId), inviterId ? String(inviterId) : null, code ? String(code) : null, now);
  if (inviterId) bumpInviter(guildId, inviterId, 'joins');
  return id;
}

function bumpInviter(guildId, inviterId, column) {
  const safe = column === 'leaves' ? 'leaves' : 'joins';
  getDb()
    .prepare(
      `INSERT INTO invite_stats (guild_id, inviter_id, joins, leaves, updated_at)
       VALUES (?, ?, ${safe === 'joins' ? 1 : 0}, ${safe === 'leaves' ? 1 : 0}, ?)
       ON CONFLICT(guild_id, inviter_id) DO UPDATE SET
         ${safe} = ${safe} + 1,
         updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(inviterId), Date.now());
}

/** Marks the newest open join as left and counts one leave for the inviter. */
export function recordInviteLeave(guildId, userId, now = Date.now()) {
  const row = getDb()
    .prepare(
      'SELECT * FROM invite_joins WHERE guild_id = ? AND user_id = ? AND left_at IS NULL ORDER BY joined_at DESC LIMIT 1',
    )
    .get(String(guildId), String(userId));
  if (!row) return null;
  getDb().prepare('UPDATE invite_joins SET left_at = ? WHERE id = ?').run(now, row.id);
  if (row.inviter_id) bumpInviter(guildId, row.inviter_id, 'leaves');
  return row;
}

export function inviterForUser(guildId, userId) {
  return (
    getDb()
      .prepare(
        'SELECT * FROM invite_joins WHERE guild_id = ? AND user_id = ? AND inviter_id IS NOT NULL ORDER BY joined_at DESC LIMIT 1',
      )
      .get(String(guildId), String(userId)) ?? null
  );
}

export function inviteSummary(guildId, userId) {
  const row = getDb()
    .prepare('SELECT * FROM invite_stats WHERE guild_id = ? AND inviter_id = ?')
    .get(String(guildId), String(userId));
  const joins = Number(row?.joins ?? 0);
  const leaves = Number(row?.leaves ?? 0);
  const active = Math.max(0, joins - leaves);
  const above = Number(
    getDb()
      .prepare(
        'SELECT COUNT(*) AS n FROM invite_stats WHERE guild_id = ? AND (joins - leaves) > ?',
      )
      .get(String(guildId), active)?.n ?? 0,
  );
  return { joins, leaves, active, rank: joins > 0 ? above + 1 : null };
}

export function topInviters(guildId, limit = 10) {
  return getDb()
    .prepare(
      `SELECT inviter_id, joins, leaves, (joins - leaves) AS active
       FROM invite_stats WHERE guild_id = ? AND joins > 0
       ORDER BY active DESC, joins DESC LIMIT ?`,
    )
    .all(String(guildId), Math.max(1, Math.trunc(Number(limit) || 10)))
    .map((row) => ({
      inviterId: row.inviter_id,
      joins: Number(row.joins) || 0,
      leaves: Number(row.leaves) || 0,
      active: Number(row.active) || 0,
    }));
}
