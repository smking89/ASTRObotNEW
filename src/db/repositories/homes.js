import { getDb } from '../index.js';

/** Saved teleport-home points, one row per user per guild. */
export function getHome(guildId, userId) {
  return (
    getDb()
      .prepare('SELECT * FROM player_homes WHERE guild_id = ? AND user_id = ?')
      .get(String(guildId), String(userId)) ?? null
  );
}

export function saveHome({ guildId, userId, x, y, z, now = Date.now() }) {
  getDb()
    .prepare(
      `INSERT INTO player_homes (guild_id, user_id, x, y, z, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET
         x = excluded.x, y = excluded.y, z = excluded.z, updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(userId), Number(x), Number(y), Number(z), now);
  return getHome(guildId, userId);
}

export function deleteHome(guildId, userId) {
  return (
    getDb()
      .prepare('DELETE FROM player_homes WHERE guild_id = ? AND user_id = ?')
      .run(String(guildId), String(userId)).changes > 0
  );
}
