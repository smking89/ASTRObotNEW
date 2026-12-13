import { getDb } from '../index.js';

/**
 * Payment keys for reward parts.
 *
 * A part is paid and its key is written in one transaction. A retry first
 * checks the key, so a crash between the payment and the grant record cannot
 * pay the same part twice. The key belongs to one grant: guild, player,
 * milestone, streak start and part.
 */

export function claimRewardDeliveryKey(key, at = Date.now()) {
  const info = getDb()
    .prepare('INSERT OR IGNORE INTO reward_delivery_keys (key, created_at) VALUES (?, ?)')
    .run(String(key), Number(at) || Date.now());
  return Number(info.changes ?? 0) > 0;
}

export function hasRewardDeliveryKey(key) {
  return Boolean(getDb().prepare('SELECT 1 FROM reward_delivery_keys WHERE key = ?').get(String(key)));
}

export function countRewardDeliveryKeys(guildPrefix) {
  const row = getDb()
    .prepare('SELECT COUNT(*) AS count FROM reward_delivery_keys WHERE key LIKE ?')
    .get(`${String(guildPrefix)}%`);
  return Number(row?.count ?? 0);
}
