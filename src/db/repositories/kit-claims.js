import { getDb } from '../index.js';

/** Last time a player claimed one kit, used by the per-kit cooldown. */

const keyOf = (value) => String(value ?? '').trim().toLowerCase();

export function getKitClaim(guildId, userId, kitKey) {
  return (
    getDb()
      .prepare('SELECT * FROM kit_claims WHERE guild_id = ? AND user_id = ? AND kit_key = ?')
      .get(String(guildId), String(userId), keyOf(kitKey)) ?? null
  );
}

/** A renamed kit keeps its claim times, so a rename cannot reset a cooldown. */
export function renameKitClaim({ guildId, from, to }) {
  const db = getDb();
  db.prepare(
    `INSERT INTO kit_claims (guild_id, user_id, kit_key, last_claimed_at)
     SELECT guild_id, user_id, ?, last_claimed_at FROM kit_claims WHERE guild_id = ? AND kit_key = ?
     ON CONFLICT(guild_id, user_id, kit_key) DO UPDATE SET last_claimed_at = MAX(last_claimed_at, excluded.last_claimed_at)`,
  ).run(keyOf(to), String(guildId), keyOf(from));
  db.prepare('DELETE FROM kit_claims WHERE guild_id = ? AND kit_key = ?').run(String(guildId), keyOf(from));
}

export function recordKitClaim({ guildId, userId, kitKey, at = Date.now() }) {
  getDb()
    .prepare(
      `INSERT INTO kit_claims (guild_id, user_id, kit_key, last_claimed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, kit_key) DO UPDATE SET last_claimed_at = excluded.last_claimed_at`,
    )
    .run(String(guildId), String(userId), keyOf(kitKey), Number(at) || Date.now());
}
