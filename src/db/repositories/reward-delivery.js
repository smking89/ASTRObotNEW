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

/** Frees a key after the console refused the reward, so a retry may try again. */
export function releaseRewardDeliveryKey(key) {
  return Number(getDb().prepare('DELETE FROM reward_delivery_keys WHERE key = ?').run(String(key)).changes ?? 0) > 0;
}

/**
 * Drops keys that can no longer guard a retry. A failed grant stops after five
 * attempts, so a key older than the window has no further use.
 */
export function pruneRewardDeliveryKeys(before = Date.now() - 30 * 86_400_000) {
  const info = getDb().prepare('DELETE FROM reward_delivery_keys WHERE created_at < ?').run(Number(before));
  return Number(info.changes ?? 0);
}
