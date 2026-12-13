import { getDb } from '../index.js';

/**
 * Login streak grants.
 *
 * The key is (guild, player, milestone, streak start). A player who reaches 7
 * days gets the 7 day reward once per run. A gap starts a new run, so the
 * reward can be earned again later.
 */

export function claimLoginStreakReward({ guildId, userId, milestone, streakStart, at = Date.now(), payload = {} }) {
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO login_streak_rewards (guild_id, user_id, milestone, streak_start, granted_at, payload)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(String(guildId), String(userId), Number(milestone), String(streakStart), Number(at) || Date.now(), JSON.stringify(payload));
  return Number(info.changes ?? 0) > 0;
}

export function listLoginStreakRewards(guildId, userId, limit = 10) {
  return getDb()
    .prepare(
      `SELECT * FROM login_streak_rewards WHERE guild_id = ? AND user_id = ?
       ORDER BY granted_at DESC LIMIT ?`,
    )
    .all(String(guildId), String(userId), Math.max(1, Math.min(50, Number(limit) || 10)));
}

export function countLoginStreakRewards(guildId) {
  const row = getDb().prepare('SELECT COUNT(*) AS count FROM login_streak_rewards WHERE guild_id = ?').get(String(guildId));
  return Number(row?.count ?? 0);
}
