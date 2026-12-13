import { getDb } from '../index.js';
import { env } from '../../config/env.js';

/** Deploy history: when, where, by whom and which command fields changed. */

function hydrate(row) {
  if (!row) return null;
  let changes;
  try {
    changes = JSON.parse(row.changed_fields);
  } catch {
    changes = [];
  }
  return { ...row, changes };
}

export function saveDeployHistory({
  scope,
  guildId = null,
  actorId = null,
  source = 'startup',
  changes = [],
  count = 0,
  now = Date.now(),
}) {
  const db = getDb();
  if (env.retentionDays > 0) {
    db.prepare('DELETE FROM command_deploy_history WHERE created_at < ?').run(
      now - env.retentionDays * 24 * 3_600_000,
    );
  }
  db.prepare(
    `INSERT INTO command_deploy_history (scope, guild_id, actor_id, source, changed_fields, command_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(String(scope), guildId, actorId, String(source), JSON.stringify(changes ?? []), Number(count), now);
}

export function listDeployHistory(scope, limit = 10) {
  return getDb()
    .prepare('SELECT * FROM command_deploy_history WHERE scope = ? ORDER BY id DESC LIMIT ?')
    .all(String(scope), Number(limit))
    .map(hydrate);
}
