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

export function recordKitClaim({ guildId, userId, kitKey, at = Date.now() }) {
  getDb()
    .prepare(
      `INSERT INTO kit_claims (guild_id, user_id, kit_key, last_claimed_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, kit_key) DO UPDATE SET last_claimed_at = excluded.last_claimed_at`,
    )
    .run(String(guildId), String(userId), keyOf(kitKey), Number(at) || Date.now());
}
