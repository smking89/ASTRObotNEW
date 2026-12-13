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

/** Bumps the sent counter after one real alert reached a channel. */
export function recordAutomationSend({ guildId, ruleId, at = Date.now() }) {
  getDb()
    .prepare(
      `INSERT INTO ucord_automation_stats (guild_id, rule_id, sent, last_sent_at)
       VALUES (?, ?, 1, ?)
       ON CONFLICT (guild_id, rule_id) DO UPDATE SET sent = sent + 1, last_sent_at = excluded.last_sent_at`,
    )
    .run(String(guildId), String(ruleId), Number(at) || Date.now());
}

/** Sent counts per rule for one guild: `{ ruleId: { sent, lastAt } }`. */
export function automationSentCounts(guildId) {
  const rows = getDb()
    .prepare('SELECT rule_id, sent, last_sent_at FROM ucord_automation_stats WHERE guild_id = ?')
    .all(String(guildId));
  const counts = {};
  for (const row of rows) {
    counts[row.rule_id] = { sent: Number(row.sent ?? 0), lastAt: row.last_sent_at == null ? null : Number(row.last_sent_at) };
  }
  return counts;
}

export function countAutomationRuns(guildId, ruleId = null) {
  const row = ruleId
    ? getDb()
        .prepare('SELECT COUNT(*) AS count FROM ucord_automation_runs WHERE guild_id = ? AND rule_id = ?')
        .get(String(guildId), String(ruleId))
    : getDb().prepare('SELECT COUNT(*) AS count FROM ucord_automation_runs WHERE guild_id = ?').get(String(guildId));
  return Number(row?.count ?? 0);
}
