import { getDb } from '../index.js';

/**
 * Automation guards.
 *
 * `ucord_automation_runs` is the idempotency key: the primary key is
 * (guild_id, rule_id, event_id), so a replayed event can never send twice.
 * `ucord_automation_cooldowns` rate-limits one rule per server.
 */

export function claimAutomationRun({ guildId, ruleId, eventId, now = Date.now() }) {
  return (
    getDb()
      .prepare(
        `INSERT OR IGNORE INTO ucord_automation_runs (guild_id, rule_id, event_id, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(String(guildId), String(ruleId), String(eventId), Number(now) || Date.now()).changes > 0
  );
}

/** True only when enough time passed, and stamps the new time in the same step. */
export function claimAutomationCooldown({ guildId, ruleId, scope = '', now = Date.now(), cooldownMs = 0 }) {
  const at = Number(now) || Date.now();
  const key = [String(guildId), String(ruleId), String(scope ?? '')];
  const db = getDb();
  const row = db
    .prepare('SELECT last_at FROM ucord_automation_cooldowns WHERE guild_id = ? AND rule_id = ? AND scope = ?')
    .get(...key);
  if (row && at - Number(row.last_at) < Math.max(0, Number(cooldownMs) || 0)) return false;

  db.prepare(
    `INSERT INTO ucord_automation_cooldowns (guild_id, rule_id, scope, last_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (guild_id, rule_id, scope) DO UPDATE SET last_at = excluded.last_at`,
  ).run(...key, at);
  return true;
}

export function countAutomationRuns(guildId, ruleId = null) {
  const row = ruleId
    ? getDb()
        .prepare('SELECT COUNT(*) AS count FROM ucord_automation_runs WHERE guild_id = ? AND rule_id = ?')
        .get(String(guildId), String(ruleId))
    : getDb().prepare('SELECT COUNT(*) AS count FROM ucord_automation_runs WHERE guild_id = ?').get(String(guildId));
  return Number(row?.count ?? 0);
}
