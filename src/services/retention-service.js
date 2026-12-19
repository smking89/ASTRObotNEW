import { env } from '../config/env.js';
import { getDb } from '../db/index.js';
import { createLogger } from '../core/logger.js';
import { pruneHistory } from './history-service.js';
import { pruneAnalytics } from './analytics-tracker.js';
import { pruneLoginStreakReminders, pruneLoginStreakRewards } from '../db/repositories/login-streak.js';
import { pruneRewardDeliveryKeys } from '../db/repositories/reward-delivery.js';

const log = createLogger('retention');

/**
 * Deletes high-volume history rows older than the retention window. A live
 * server writes transactions, killfeed rows and telemetry forever, and the
 * pre-migration backup copies the whole file each time.
 *
 * Rows that are still pending are never touched: a killfeed row that has not
 * been posted yet, or an announcement that is still retrying.
 */
export function runRetention({ now = Date.now(), days = env.retentionDays } = {}) {
  // History has its own fixed one-year window, so it runs even when the
  // high-volume retention is switched off.
  const historyRemoved = pruneHistory({ now });
  pruneAnalytics({ now });
  // A payment key only guards a retry, and a failed grant stops after five
  // attempts. Thirty days is far longer than any retry can wait.
  const keysRemoved = pruneRewardDeliveryKeys(now - 30 * 86_400_000);
  if (keysRemoved > 0) log.info(`Retention: deleted ${keysRemoved} old reward key(s).`);
  // A streak grant is history after a year; the streak window is 60 days.
  const grantsRemoved = pruneLoginStreakRewards(now - 365 * 86_400_000);
  if (grantsRemoved > 0) log.info(`Retention: deleted ${grantsRemoved} old streak grant(s).`);
  const remindersRemoved = pruneLoginStreakReminders(now - 365 * 86_400_000);
  if (remindersRemoved > 0) log.info(`Retention: deleted ${remindersRemoved} old streak reminder(s).`);
  const keep = Math.max(0, Math.trunc(Number(days) || 0));
  if (keep === 0) return { skipped: true, deleted: {}, historyRemoved, keysRemoved, grantsRemoved };

  const cutoff = now - keep * 86_400_000;
  const plan = [
    ['transactions', 'DELETE FROM transactions WHERE created_at < ?'],
    ['killfeed_events', "DELETE FROM killfeed_events WHERE created_at < ? AND status NOT IN ('pending', 'processing')"],
    ['player_sessions', 'DELETE FROM player_sessions WHERE started_at < ? AND ended_at IS NOT NULL'],
    ['telemetry_events', 'DELETE FROM telemetry_events WHERE created_at < ?'],
    ['ucord_events', 'DELETE FROM ucord_events WHERE received_at < ?'],
    ['ucord_raid_history', 'DELETE FROM ucord_raid_history WHERE received_at < ?'],
    ['ucord_world_events', 'DELETE FROM ucord_world_events WHERE received_at < ?'],
    ['ucord_automation_runs', 'DELETE FROM ucord_automation_runs WHERE created_at < ?'],
    ['ucord_automation_cooldowns', 'DELETE FROM ucord_automation_cooldowns WHERE last_at < ?'],
    ['danger_points', 'DELETE FROM danger_points WHERE created_at < ?'],
    // Unresolved delivery rows stay until a person looks at them.
    ['delivery_log', "DELETE FROM delivery_log WHERE created_at < ? AND status NOT IN ('sending', 'unconfirmed', 'error')"],
  ];

  // Read once, outside the loop: a missing database must fail loudly, not
  // look like "nothing to delete".
  const db = getDb();
  const deleted = {};
  for (const [table, sql] of plan) {
    try {
      const info = db.prepare(sql).run(cutoff);
      deleted[table] = Number(info.changes ?? 0);
    } catch (error) {
      log.warn(`could not prune ${table}: ${error.message}`);
    }
  }

  const total = Object.values(deleted).reduce((sum, count) => sum + count, 0);
  if (total > 0) log.info(`Retention: deleted ${total} row(s) older than ${keep} day(s).`);
  return { skipped: false, days: keep, deleted, historyRemoved, keysRemoved, grantsRemoved };
}
