import { randomUUID } from 'node:crypto';
import { getDb } from '../index.js';

/** Shared player cooldowns used by in-game Quick Chat and Discord panels. */

const keyOf = (value) => String(value ?? '').trim().toLowerCase();

export function getCooldown(guildId, userId, actionKey, now = Date.now()) {
  return (
    getDb()
      .prepare(
        `SELECT * FROM player_cooldowns
         WHERE guild_id = ? AND user_id = ? AND action_key = ? AND expires_at > ?`,
      )
      .get(String(guildId), String(userId), keyOf(actionKey), Number(now)) ?? null
  );
}

export function cooldownRemaining(guildId, userId, actionKey, now = Date.now()) {
  const row = getCooldown(guildId, userId, actionKey, now);
  return row ? Math.max(0, Number(row.expires_at) - Number(now)) : 0;
}

export function setCooldown({ guildId, userId, actionKey, expiresAt, now = Date.now() }) {
  const until = Number(expiresAt);
  if (!Number.isFinite(until) || until <= now) return null;
  getDb()
    .prepare(
      `INSERT INTO player_cooldowns (guild_id, user_id, action_key, expires_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id, action_key) DO UPDATE SET
         expires_at = MAX(player_cooldowns.expires_at, excluded.expires_at),
         updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(userId), keyOf(actionKey), until, Number(now));
  return { actionKey: keyOf(actionKey), expiresAt: until };
}

export function clearCooldown(guildId, userId, actionKey) {
  return (
    getDb()
      .prepare('DELETE FROM player_cooldowns WHERE guild_id = ? AND user_id = ? AND action_key = ?')
      .run(String(guildId), String(userId), keyOf(actionKey)).changes > 0
  );
}

/** Combat Lock state: one row per player per guild. */

export function getCombatState(guildId, userId, now = Date.now()) {
  return (
    getDb()
      .prepare(
        'SELECT * FROM combat_state WHERE guild_id = ? AND user_id = ? AND locked_until > ?',
      )
      .get(String(guildId), String(userId), Number(now)) ?? null
  );
}

export function combatRemaining(guildId, userId, now = Date.now()) {
  const row = getCombatState(guildId, userId, now);
  return row ? Math.max(0, Number(row.locked_until) - Number(now)) : 0;
}

export function setCombatLock({ guildId, userId, lockedUntil, reason = null, now = Date.now() }) {
  const until = Number(lockedUntil);
  if (!Number.isFinite(until) || until <= now) return null;
  getDb()
    .prepare(
      `INSERT INTO combat_state (guild_id, user_id, locked_until, reason, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET
         locked_until = MAX(combat_state.locked_until, excluded.locked_until),
         reason = CASE WHEN excluded.locked_until >= combat_state.locked_until THEN excluded.reason ELSE combat_state.reason END,
         updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(userId), until, reason ? String(reason).slice(0, 120) : null, Number(now));
  return { lockedUntil: until };
}

export function clearCombatLock(guildId, userId) {
  return (
    getDb()
      .prepare('DELETE FROM combat_state WHERE guild_id = ? AND user_id = ?')
      .run(String(guildId), String(userId)).changes > 0
  );
}

/** Active Dial-A-Ride two-step session for in-game Quick Chat. */

export function saveDarSession({ guildId, userId, expiresAt, now = Date.now() }) {
  getDb()
    .prepare(
      `INSERT INTO dial_a_ride_sessions (guild_id, user_id, expires_at, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id, user_id) DO UPDATE SET
         expires_at = excluded.expires_at,
         created_at = excluded.created_at`,
    )
    .run(String(guildId), String(userId), Number(expiresAt), Number(now));
  return { guildId: String(guildId), userId: String(userId), expiresAt: Number(expiresAt) };
}

export function getDarSession(guildId, userId, now = Date.now()) {
  const row =
    getDb()
      .prepare('SELECT * FROM dial_a_ride_sessions WHERE guild_id = ? AND user_id = ?')
      .get(String(guildId), String(userId)) ?? null;
  if (!row) return null;
  if (Number(row.expires_at) <= Number(now)) {
    clearDarSession(guildId, userId);
    return null;
  }
  return row;
}

export function clearDarSession(guildId, userId) {
  return (
    getDb()
      .prepare('DELETE FROM dial_a_ride_sessions WHERE guild_id = ? AND user_id = ?')
      .run(String(guildId), String(userId)).changes > 0
  );
}

/** Team summon prompts. */

export function createSummonRequest({ guildId, fromUserId, toUserId, expiresAt, now = Date.now() }) {
  const id = `sum_${randomUUID().replaceAll('-', '').slice(0, 20)}`;
  getDb()
    .prepare(
      `INSERT INTO teleport_summon_requests
         (id, guild_id, from_user_id, to_user_id, expires_at, created_at, status)
       VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
    )
    .run(id, String(guildId), String(fromUserId), String(toUserId), Number(expiresAt), Number(now));
  return getSummonRequest(id);
}

export function getSummonRequest(id) {
  return (
    getDb().prepare('SELECT * FROM teleport_summon_requests WHERE id = ?').get(String(id)) ?? null
  );
}

/** Pending, unexpired summon requests addressed to one member, newest first. */
export function listPendingSummonRequests(guildId, userId, now = Date.now()) {
  return getDb()
    .prepare(
      `SELECT * FROM teleport_summon_requests
       WHERE guild_id = ? AND to_user_id = ? AND status = 'pending' AND expires_at > ?
       ORDER BY created_at DESC`,
    )
    .all(String(guildId), String(userId), Number(now));
}

export function resolveSummonRequest(id, status, now = Date.now()) {
  getDb()
    .prepare("UPDATE teleport_summon_requests SET status = ?, resolved_at = ? WHERE id = ? AND status = 'pending'")
    .run(String(status), Number(now), String(id));
  return getSummonRequest(id);
}
