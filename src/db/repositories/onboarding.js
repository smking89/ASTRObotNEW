import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/** Persistence for the onboarding suite. */

export function recordOnboardingEvent({ guildId, userId, kind }) {
  getDb()
    .prepare('INSERT INTO onboarding_events (guild_id, user_id, kind, created_at) VALUES (?, ?, ?, ?)')
    .run(guildId, userId, kind, Date.now());
}

export function onboardingGrowth(guildId, since = Date.now() - 30 * 86_400_000) {
  const rows = getDb()
    .prepare('SELECT kind, COUNT(*) AS count FROM onboarding_events WHERE guild_id = ? AND created_at >= ? GROUP BY kind')
    .all(guildId, since);
  const byKind = Object.fromEntries(rows.map((row) => [row.kind, Number(row.count) || 0]));
  const daily = getDb()
    .prepare(
      `SELECT substr(date(created_at / 1000, 'unixepoch'), 1, 10) AS day,
              SUM(CASE WHEN kind = 'join' THEN 1 ELSE 0 END) AS joins,
              SUM(CASE WHEN kind = 'leave' THEN 1 ELSE 0 END) AS leaves
       FROM onboarding_events WHERE guild_id = ? AND created_at >= ?
       GROUP BY day ORDER BY day ASC`,
    )
    .all(guildId, since);
  return { joins: byKind.join ?? 0, leaves: byKind.leave ?? 0, daily };
}

export function recentJoins(guildId, since = Date.now() - 30 * 86_400_000) {
  return getDb()
    .prepare("SELECT * FROM onboarding_events WHERE guild_id = ? AND kind = 'join' AND created_at >= ? ORDER BY created_at DESC LIMIT 500")
    .all(guildId, since);
}

export function createVerification({ guildId, userId, channelId = null, messageId = null, expiresAt, code = null }) {
  const id = uniqueId('verify');
  getDb()
    .prepare(
      'INSERT INTO onboarding_verifications (id, guild_id, user_id, channel_id, message_id, expires_at, created_at, code) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, guildId, userId, channelId, messageId, expiresAt, Date.now(), code ? String(code) : null);
  return getVerification(id);
}

export function recordVerificationAttempt(id) {
  getDb().prepare('UPDATE onboarding_verifications SET attempts = attempts + 1 WHERE id = ?').run(id);
  return getVerification(id);
}

export function getVerification(id) {
  return getDb().prepare('SELECT * FROM onboarding_verifications WHERE id = ?').get(id) ?? null;
}

export function markVerified(id) {
  getDb().prepare('UPDATE onboarding_verifications SET verified_at = ? WHERE id = ?').run(Date.now(), id);
  return getVerification(id);
}

export function pendingVerifications(guildId, now = Date.now()) {
  return getDb()
    .prepare('SELECT * FROM onboarding_verifications WHERE guild_id = ? AND verified_at IS NULL AND expires_at <= ?')
    .all(guildId, now);
}

export function expireVerification(id) {
  getDb().prepare('UPDATE onboarding_verifications SET verified_at = -1 WHERE id = ?').run(id);
}

export function setTempChannel({ channelId, guildId, ownerId, categoryId = null }) {
  getDb()
    .prepare('INSERT OR REPLACE INTO temp_channels (channel_id, guild_id, owner_id, category_id, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(channelId, guildId, ownerId, categoryId, Date.now());
}

export function getTempChannel(channelId) {
  return getDb().prepare('SELECT * FROM temp_channels WHERE channel_id = ?').get(channelId) ?? null;
}

export function deleteTempChannel(channelId) {
  return getDb().prepare('DELETE FROM temp_channels WHERE channel_id = ?').run(channelId).changes > 0;
}

export function hasTimeRole(guildId, userId, roleId) {
  return Boolean(
    getDb()
      .prepare('SELECT 1 FROM time_role_grants WHERE guild_id = ? AND user_id = ? AND role_id = ?')
      .get(guildId, userId, roleId),
  );
}

export function grantTimeRole(guildId, userId, roleId) {
  getDb()
    .prepare('INSERT OR IGNORE INTO time_role_grants (guild_id, user_id, role_id, granted_at) VALUES (?, ?, ?, ?)')
    .run(guildId, userId, roleId, Date.now());
}
