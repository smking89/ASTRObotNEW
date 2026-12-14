import { getDb } from '../index.js';

/**
 * Login streak grants.
 *
 * The key is (guild, player, milestone, streak start). A player who reaches 7
 * days gets the 7 day reward once per run. A gap starts a new run, so the
 * reward can be earned again later.
 *
 * A grant stores the parts it paid (`delivered`) and the parts that failed
 * (`pending`). A row is complete only when nothing is pending, so a failed
 * part is paid by a later retry instead of being lost.
 */

const MAX_ATTEMPTS = 5;

export function claimLoginStreakReward({
  guildId,
  userId,
  milestone,
  streakStart,
  at = Date.now(),
  payload = {},
  pending = [],
}) {
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO login_streak_rewards
         (guild_id, user_id, milestone, streak_start, granted_at, payload, pending)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      String(guildId),
      String(userId),
      Number(milestone),
      String(streakStart),
      Number(at) || Date.now(),
      JSON.stringify(payload),
      JSON.stringify(Array.isArray(pending) ? pending : []),
    );
  return Number(info.changes ?? 0) > 0;
}

/** Writes the outcome of one delivery attempt. */
export function recordLoginStreakDelivery({
  guildId,
  userId,
  milestone,
  streakStart,
  delivered = [],
  pending = [],
  at = Date.now(),
}) {
  const done = pending.length === 0;
  const info = getDb()
    .prepare(
      `UPDATE login_streak_rewards
          SET delivered = ?, pending = ?, attempts = attempts + 1, last_attempt_at = ?, completed_at = ?
        WHERE guild_id = ? AND user_id = ? AND milestone = ? AND streak_start = ?`,
    )
    .run(
      JSON.stringify(delivered),
      JSON.stringify(pending),
      Number(at) || Date.now(),
      done ? Number(at) || Date.now() : null,
      String(guildId),
      String(userId),
      Number(milestone),
      String(streakStart),
    );
  return Number(info.changes ?? 0) > 0;
}

/**
 * Rows with a part still to pay. A row waits at least a minute between
 * attempts and stops after five, so a broken reward cannot loop forever.
 */
export function listPendingLoginStreakRewards(
  guildId,
  { now = Date.now(), limit = 25, maxAttempts = MAX_ATTEMPTS, retryAfterMs = 60_000 } = {},
) {
  return getDb()
    .prepare(
      `SELECT * FROM login_streak_rewards
        WHERE guild_id = ? AND completed_at IS NULL AND pending != '[]'
          AND attempts < ? AND (last_attempt_at IS NULL OR last_attempt_at <= ?)
        ORDER BY granted_at ASC LIMIT ?`,
    )
    .all(
      String(guildId),
      Number(maxAttempts),
      Number(now) - Math.max(0, Number(retryAfterMs) || 0),
      Math.max(1, Math.min(100, Number(limit) || 25)),
    );
}

export function countPendingLoginStreakRewards(guildId) {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS count FROM login_streak_rewards
        WHERE guild_id = ? AND completed_at IS NULL AND pending != '[]'`,
    )
    .get(String(guildId));
  return Number(row?.count ?? 0);
}

/**
 * Drops grants older than the window. A retry never looks at them, and the
 * streak window is 60 days, so an old run can never be claimed again.
 */
export function pruneLoginStreakRewards(before = Date.now() - 365 * 86_400_000) {
  const info = getDb().prepare('DELETE FROM login_streak_rewards WHERE granted_at < ?').run(Number(before));
  return Number(info.changes ?? 0);
}

/** Grants that used every attempt and were not reported to staff yet. */
export function listStuckLoginStreakRewards(maxAttempts = MAX_ATTEMPTS, limit = 20) {
  return getDb()
    .prepare(
      `SELECT * FROM login_streak_rewards
        WHERE completed_at IS NULL AND pending != '[]' AND attempts >= ? AND alerted_at IS NULL
        ORDER BY granted_at ASC LIMIT ?`,
    )
    .all(Number(maxAttempts), Math.max(1, Math.min(50, Number(limit) || 20)));
}

/**
 * Candidates for a staff alert, before the per-server attempt limit is known.
 * The caller filters each row against that server's setting.
 */
export function listAlertableLoginStreakRewards(limit = 200) {
  return getDb()
    .prepare(
      `SELECT * FROM login_streak_rewards
        WHERE completed_at IS NULL AND pending != '[]' AND attempts >= 1 AND alerted_at IS NULL
        ORDER BY granted_at ASC LIMIT ?`,
    )
    .all(Math.max(1, Math.min(200, Number(limit) || 200)));
}

/** One grant row, by its full key. */
export function getLoginStreakReward({ guildId, userId, milestone, streakStart }) {
  return (
    getDb()
      .prepare(
        `SELECT * FROM login_streak_rewards
          WHERE guild_id = ? AND user_id = ? AND milestone = ? AND streak_start = ?`,
      )
      .get(String(guildId), String(userId), Number(milestone), String(streakStart)) ?? null
  );
}

/** True when this reminder was already sent for this run. */
export function hasLoginStreakReminder({ guildId, userId, milestone, streakStart }) {
  return Boolean(
    getDb()
      .prepare(
        `SELECT 1 FROM login_streak_reminders
          WHERE guild_id = ? AND user_id = ? AND milestone = ? AND streak_start = ?`,
      )
      .get(String(guildId), String(userId), Number(milestone), String(streakStart)),
  );
}

/** Marks a reminder as sent. False means it was already sent. */
export function claimLoginStreakReminder({ guildId, userId, milestone, streakStart, at = Date.now() }) {
  const info = getDb()
    .prepare(
      `INSERT OR IGNORE INTO login_streak_reminders (guild_id, user_id, milestone, streak_start, sent_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(String(guildId), String(userId), Number(milestone), String(streakStart), Number(at) || Date.now());
  return Number(info.changes ?? 0) > 0;
}

export function pruneLoginStreakReminders(before = Date.now() - 365 * 86_400_000) {
  const info = getDb().prepare('DELETE FROM login_streak_reminders WHERE sent_at < ?').run(Number(before));
  return Number(info.changes ?? 0);
}

export function markLoginStreakRewardAlerted({ guildId, userId, milestone, streakStart, at = Date.now() }) {
  const info = getDb()
    .prepare(
      `UPDATE login_streak_rewards SET alerted_at = ?
        WHERE guild_id = ? AND user_id = ? AND milestone = ? AND streak_start = ?`,
    )
    .run(Number(at) || Date.now(), String(guildId), String(userId), Number(milestone), String(streakStart));
  return Number(info.changes ?? 0) > 0;
}

/** Rows that used every attempt and still have a part to pay. */
export function countStuckLoginStreakRewards(guildId, maxAttempts = MAX_ATTEMPTS) {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS count FROM login_streak_rewards
        WHERE guild_id = ? AND completed_at IS NULL AND pending != '[]' AND attempts >= ?`,
    )
    .get(String(guildId), Number(maxAttempts));
  return Number(row?.count ?? 0);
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
