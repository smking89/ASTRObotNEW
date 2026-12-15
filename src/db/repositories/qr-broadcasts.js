import { getDb } from '../index.js';

/** Saved QR broadcast presets. One guild owns each row. */

function mapRow(row) {
  if (!row) return null;
  return {
    ...row,
    name: String(row.name ?? '').trim() || 'QR broadcast',
    size: Number(row.size) || 80,
    interval_minutes: Number(row.interval_minutes) || 15,
    bold: Boolean(row.bold),
    enabled: Boolean(row.enabled),
  };
}

export function listQrBroadcasts(guildId) {
  return getDb()
    .prepare('SELECT * FROM qr_broadcasts WHERE guild_id = ? ORDER BY name COLLATE NOCASE ASC, id ASC')
    .all(guildId)
    .map(mapRow);
}

export function getQrBroadcast(guildId, id) {
  return mapRow(getDb().prepare('SELECT * FROM qr_broadcasts WHERE guild_id = ? AND id = ?').get(guildId, Number(id)) ?? null);
}

export function getQrBroadcastRowByName(guildId, name) {
  return mapRow(
    getDb()
      .prepare('SELECT * FROM qr_broadcasts WHERE guild_id = ? AND lower(name) = lower(?) ORDER BY id ASC LIMIT 1')
      .get(guildId, String(name ?? '').trim()) ?? null,
  );
}

export function createQrBroadcastRow({
  guildId,
  name,
  url,
  qrPosition,
  topText = null,
  sideText = null,
  bottomText = null,
  color,
  size,
  bold = false,
  hudMode,
  zoneName = null,
  intervalMinutes,
  enabled = true,
  nextRunAt = null,
  createdAt = Date.now(),
}) {
  const db = getDb();
  const result = db
    .prepare(
      `INSERT INTO qr_broadcasts
         (guild_id, name, url, qr_position, top_text, side_text, bottom_text, color, size, bold,
          hud_mode, zone_name, interval_minutes, enabled, next_run_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      guildId,
      name,
      url,
      qrPosition,
      topText,
      sideText,
      bottomText,
      color,
      size,
      bold ? 1 : 0,
      hudMode,
      zoneName,
      intervalMinutes,
      enabled ? 1 : 0,
      nextRunAt,
      createdAt,
      createdAt,
    );
  return getQrBroadcast(guildId, Number(result.lastInsertRowid));
}

export function setQrBroadcastEnabled(guildId, id, enabled, nextRunAt, updatedAt = Date.now()) {
  getDb()
    .prepare('UPDATE qr_broadcasts SET enabled = ?, next_run_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?')
    .run(enabled ? 1 : 0, nextRunAt, updatedAt, guildId, Number(id));
  return getQrBroadcast(guildId, id);
}

export function deleteQrBroadcastRow(guildId, id) {
  return getDb().prepare('DELETE FROM qr_broadcasts WHERE guild_id = ? AND id = ?').run(guildId, Number(id)).changes > 0;
}

export function dueQrBroadcasts(now = Date.now()) {
  return getDb()
    .prepare('SELECT * FROM qr_broadcasts WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at ASC LIMIT 25')
    .all(now)
    .map(mapRow);
}

export function markQrBroadcastRun(id, { sentAt = null, nextRunAt = null, reply = null, updatedAt = Date.now() } = {}) {
  const db = getDb();
  if (sentAt == null) {
    db.prepare('UPDATE qr_broadcasts SET next_run_at = ?, last_reply = ?, updated_at = ? WHERE id = ?').run(
      nextRunAt,
      reply,
      updatedAt,
      Number(id),
    );
    return;
  }
  db.prepare('UPDATE qr_broadcasts SET last_sent_at = ?, next_run_at = ?, last_reply = ?, updated_at = ? WHERE id = ?').run(
    Number(sentAt),
    nextRunAt,
    reply,
    updatedAt,
    Number(id),
  );
}
