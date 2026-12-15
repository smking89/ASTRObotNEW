import { getDb } from '../index.js';

/** Saved teleport-home points, one row per user, slot and guild. */
export function listHomes(guildId, userId) {
  return (
    getDb()
      .prepare('SELECT * FROM player_homes WHERE guild_id = ? AND user_id = ? ORDER BY slot ASC')
      .all(String(guildId), String(userId))
  );
}

export function getHome(guildId, userId, slot = null) {
  if (slot !== null && slot !== undefined && slot !== '') {
    return (
      getDb()
        .prepare('SELECT * FROM player_homes WHERE guild_id = ? AND user_id = ? AND slot = ?')
        .get(String(guildId), String(userId), Math.max(1, Math.trunc(Number(slot) || 1))) ?? null
    );
  }
  return (
    getDb()
      .prepare('SELECT * FROM player_homes WHERE guild_id = ? AND user_id = ? ORDER BY slot ASC LIMIT 1')
      .get(String(guildId), String(userId)) ?? null
  );
}

export function saveHome({ guildId, userId, slot = 1, x, y, z, now = Date.now() }) {
  const slotNumber = Math.max(1, Math.trunc(Number(slot) || 1));
  getDb()
    .prepare(
      `INSERT INTO player_homes (guild_id, user_id, slot, x, y, z, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, slot) DO UPDATE SET
         x = excluded.x, y = excluded.y, z = excluded.z, updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(userId), slotNumber, Number(x), Number(y), Number(z), now);
  return getHome(guildId, userId, slotNumber);
}

export function deleteHome(guildId, userId, slot = null) {
  if (slot !== null && slot !== undefined && slot !== '') {
    return (
      getDb()
        .prepare('DELETE FROM player_homes WHERE guild_id = ? AND user_id = ? AND slot = ?')
        .run(String(guildId), String(userId), Math.max(1, Math.trunc(Number(slot) || 1))).changes > 0
    );
  }
  return (
    getDb()
      .prepare('DELETE FROM player_homes WHERE guild_id = ? AND user_id = ?')
      .run(String(guildId), String(userId)).changes > 0
  );
}
