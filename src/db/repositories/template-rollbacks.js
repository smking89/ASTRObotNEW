import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/** Layout copies saved before a template apply, so staff can undo for 24 hours. */

const KEEP_MS = 7 * 24 * 3_600_000;

function hydrate(row) {
  if (!row) return null;
  let payload;
  try {
    payload = JSON.parse(row.payload);
  } catch {
    payload = null;
  }
  return { ...row, payload };
}

export function saveTemplateRollback({ guildId, name = null, payload, createdBy = null, now = Date.now() }) {
  const db = getDb();
  const id = uniqueId('rbk');
  db.prepare('DELETE FROM template_rollbacks WHERE expires_at < ?').run(now - KEEP_MS);
  db.prepare(
    `INSERT INTO template_rollbacks (id, guild_id, name, payload, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, String(guildId), name, JSON.stringify(payload), createdBy, now, now + 24 * 3_600_000);
  return getTemplateRollback(guildId, id);
}

export function getTemplateRollback(guildId, id) {
  return hydrate(
    getDb().prepare('SELECT * FROM template_rollbacks WHERE guild_id = ? AND id = ?').get(String(guildId), String(id)),
  );
}

export function getOpenTemplateRollback(guildId, now = Date.now()) {
  return hydrate(
    getDb()
      .prepare(
        `SELECT * FROM template_rollbacks
         WHERE guild_id = ? AND used_at IS NULL AND expires_at > ?
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(String(guildId), now),
  );
}

export function reopenTemplateRollback(guildId, id) {
  return (
    getDb()
      .prepare('UPDATE template_rollbacks SET used_at = NULL WHERE guild_id = ? AND id = ?')
      .run(String(guildId), String(id)).changes > 0
  );
}

export function markTemplateRollbackUsed(guildId, id, now = Date.now()) {
  return (
    getDb()
      .prepare('UPDATE template_rollbacks SET used_at = ? WHERE guild_id = ? AND id = ? AND used_at IS NULL')
      .run(now, String(guildId), String(id)).changes > 0
  );
}
