import { getDb } from '../index.js';

export function savePreviewHealthRun({ guildId, issues, autoFixed = 0 }) {
  getDb()
    .prepare(
      `INSERT INTO preview_health_runs (guild_id, checked_at, issue_count, auto_fixed, issues)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET
         checked_at = excluded.checked_at,
         issue_count = excluded.issue_count,
         auto_fixed = excluded.auto_fixed,
         issues = excluded.issues`,
    )
    .run(String(guildId), Date.now(), issues.length, autoFixed, JSON.stringify(issues));
}

export function getPreviewHealthRun(guildId) {
  const row = getDb().prepare('SELECT * FROM preview_health_runs WHERE guild_id = ?').get(String(guildId));
  if (!row) return null;
  try {
    return { ...row, issues: JSON.parse(row.issues) };
  } catch {
    return { ...row, issues: [] };
  }
}

export function getPreviewHealthAlert(guildId) {
  return getDb().prepare('SELECT * FROM preview_health_alerts WHERE guild_id = ?').get(String(guildId)) ?? null;
}

export function savePreviewHealthAlert(guildId, issueHash) {
  getDb()
    .prepare(
      `INSERT INTO preview_health_alerts (guild_id, last_sent_at, issue_hash) VALUES (?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET
         last_sent_at = excluded.last_sent_at,
         issue_hash = excluded.issue_hash`,
    )
    .run(String(guildId), Date.now(), String(issueHash));
}
