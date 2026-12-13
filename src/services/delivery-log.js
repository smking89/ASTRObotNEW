import { getDb } from '../db/index.js';
import { createLogger } from '../core/logger.js';
import { sendDelivery } from './rcon/delivery.js';

const log = createLogger('delivery:log');

/** Every status a row can hold. One list, used by the queries and the status screen. */
export const DELIVERY_STATUSES = Object.freeze(['confirmed', 'unconfirmed', 'failed', 'sending', 'error']);

/** Rows that still need a person: unknown, unconfirmed or a dead socket. */
export const UNRESOLVED_STATUSES = Object.freeze(['sending', 'unconfirmed', 'error']);

const unresolvedList = `(${UNRESOLVED_STATUSES.map(() => '?').join(', ')})`;

/**
 * Records every in-game gift.
 *
 * A row is written before the console command, so a crash before the send
 * leaves `sending`, not silence. After the reply it becomes `confirmed`,
 * `failed` or `unconfirmed`.
 *
 * `unconfirmed` rows are not sent again automatically: a repeat give would
 * duplicate items when the first one did arrive. Staff look in game, then use
 * `/dev delivery` to resend or dismiss the row.
 */
export function openDelivery({ guildId, userId, kind, target, command }) {
  const now = Date.now();
  try {
    const info = getDb()
      .prepare(
        `INSERT INTO delivery_log (guild_id, user_id, kind, target, command, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'sending', ?, ?)`,
      )
      .run(String(guildId), String(userId), String(kind), String(target ?? ''), String(command), now, now);
    return Number(info.lastInsertRowid);
  } catch (error) {
    // A missing log row must never block a paid delivery.
    log.warn(`could not record a delivery: ${error.message}`);
    return null;
  }
}

/** Records a gift, sends it, and records the reply. One wrapper for every caller. */
export async function sendLogged({ guildId, userId, kind, target, command, label }, connection) {
  const id = openDelivery({ guildId, userId, kind, target, command });
  try {
    const result = await sendDelivery(connection, command, { label });
    closeDelivery(id, result.status, result.reply);
    return result;
  } catch (error) {
    closeDelivery(id, 'error', error?.message ?? 'send failed');
    throw error;
  }
}

export function closeDelivery(id, status, reply = '') {
  if (!id) return;
  try {
    getDb()
      .prepare('UPDATE delivery_log SET status = ?, reply = ?, updated_at = ? WHERE id = ?')
      .run(String(status), String(reply ?? '').slice(0, 500), Date.now(), id);
  } catch (error) {
    log.warn(`could not update delivery ${id}: ${error.message}`);
  }
}

export function getDelivery(id) {
  return getDb().prepare('SELECT * FROM delivery_log WHERE id = ?').get(Number(id)) ?? null;
}

/** Counts per status in DELIVERY_STATUSES order, since a cutoff. */
export function deliveryCounts({ sinceMs = 7 * 86_400_000 } = {}) {
  const rows = getDb()
    .prepare('SELECT status, COUNT(*) AS count FROM delivery_log WHERE created_at >= ? GROUP BY status')
    .all(Date.now() - sinceMs);
  const counts = Object.fromEntries(rows.map((row) => [row.status, Number(row.count)]));
  return Object.fromEntries(DELIVERY_STATUSES.map((status) => [status, counts[status] ?? 0]));
}

/** Every unresolved row counts, however old: age makes it more urgent, not less. */
export function unresolvedCount() {
  return getDb()
    .prepare(`SELECT COUNT(*) AS n FROM delivery_log WHERE status IN ${unresolvedList}`)
    .get(...UNRESOLVED_STATUSES).n;
}

export function recentDeliveries({ limit = 5 } = {}) {
  return getDb()
    .prepare(
      `SELECT id, guild_id, user_id, kind, target, status, created_at FROM delivery_log
       WHERE status IN ${unresolvedList}
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(...UNRESOLVED_STATUSES, limit);
}
