import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/** Layout copies saved before a template apply, so staff can undo for 24 hours. */

const KEEP_MS = 7 * 24 * 3_600_000;
/** An undo takes seconds. A claim older than this is treated as interrupted. */
export const ROLLBACK_CLAIM_MS = 10 * 60_000;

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

/**
 * Takes the copy for one undo. The update is atomic, so a double click loses,
 * and a claim left by a crashed run is taken again after the claim window.
 */
export function claimTemplateRollback(guildId, id, now = Date.now()) {
  return (
    getDb()
      .prepare(
        `UPDATE template_rollbacks SET started_at = ?
          WHERE guild_id = ? AND id = ? AND used_at IS NULL
            AND (started_at IS NULL OR started_at < ?)`,
      )
      .run(now, String(guildId), String(id), now - ROLLBACK_CLAIM_MS).changes > 0
  );
}

export function clearTemplateRollbackStart(guildId, id) {
  return (
    getDb()
      .prepare('UPDATE template_rollbacks SET started_at = NULL WHERE guild_id = ? AND id = ? AND used_at IS NULL')
      .run(String(guildId), String(id)).changes > 0
  );
}

/**
 * No undo can survive a restart, so boot releases every open claim. The copy
 * stays open and can be tried again, or used again on a later boot.
 */
export function releaseRollbackClaims() {
  return Number(
    getDb()
      .prepare('UPDATE template_rollbacks SET started_at = NULL WHERE used_at IS NULL AND started_at IS NOT NULL')
      .run().changes ?? 0,
  );
}

export function markTemplateRollbackUsed(guildId, id, now = Date.now()) {
  return (
    getDb()
      .prepare('UPDATE template_rollbacks SET used_at = ?, started_at = NULL WHERE guild_id = ? AND id = ? AND used_at IS NULL')
      .run(now, String(guildId), String(id)).changes > 0
  );
}
