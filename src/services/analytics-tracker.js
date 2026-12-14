import { getDb } from '../db/index.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('analytics');

/**
 * Analytics tracker.
 *
 * Usage is counted in memory and written once a minute into hourly and daily
 * buckets. A busy panel never writes one row per click. Unique users are kept
 * per day in `analytics_seen`, which makes daily and wipe uniques cheap.
 */

export const MODULES = Object.freeze([
  'Economy',
  'Games',
  'Teams',
  'Polls',
  'RCON',
  'Onboarding',
  'Panels',
  'White-Label',
  'Store',
]);

/** @type {Map<string, {guildId: string, module: string, action: string, uses: number, users: Set<string>}>} */
const buffer = new Map();

function keyOf(guildId, module, action) {
  return `${guildId}\u0000${module}\u0000${action}`;
}

export function trackAction({ guildId, module, action, userId = null } = {}) {
  if (!guildId || !module || !action) return;
  const key = keyOf(guildId, module, action);
  let entry = buffer.get(key);
  if (!entry) {
    entry = { guildId: String(guildId), module: String(module).slice(0, 40), action: String(action).slice(0, 80), uses: 0, users: new Set() };
    buffer.set(key, entry);
  }
  entry.uses += 1;
  if (userId) entry.users.add(String(userId));
}

/** Stores one population sample for the wipe curve and prime-time heatmap. */
export function trackPopulationSample({ guildId, serverId = null, players = 0, queue = 0, linked = 0, unlinked = 0, at = Date.now() } = {}) {
  if (!guildId) return null;
  try {
    getDb()
      .prepare(
        `INSERT INTO analytics_samples (guild_id, server_id, players, queue, linked, unlinked, at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        String(guildId),
        serverId ? String(serverId) : null,
        Math.max(0, Math.trunc(Number(players) || 0)),
        Math.max(0, Math.trunc(Number(queue) || 0)),
        Math.max(0, Math.trunc(Number(linked) || 0)),
        Math.max(0, Math.trunc(Number(unlinked) || 0)),
        Math.trunc(Number(at) || Date.now()),
      );
    return true;
  } catch (error) {
    log.warn(`Could not save a population sample: ${error.message}`);
    return null;
  }
}

const hourOf = (ms) => Math.floor(ms / 3_600_000) * 3_600_000;
const dayOf = (ms) => Math.floor(ms / 86_400_000) * 86_400_000;

/** Writes the buffer into hourly and daily buckets. Safe to call at any time. */
export function flushAnalytics({ now = Date.now() } = {}) {
  if (buffer.size === 0) return { rows: 0, users: 0 };
  const hour = hourOf(now);
  const day = dayOf(now);
  const db = getDb();
  const entries = [...buffer.values()];
  buffer.clear();

  let users = 0;
  try {
    db.exec('BEGIN IMMEDIATE');
    const counter = db.prepare(
      `INSERT INTO analytics_counters (guild_id, period, bucket, module, action, uses, users)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (guild_id, period, bucket, module, action)
       DO UPDATE SET uses = uses + excluded.uses, users = users + excluded.users`,
    );
    const seen = db.prepare(
      'INSERT OR IGNORE INTO analytics_seen (guild_id, day, module, action, user_id) VALUES (?, ?, ?, ?, ?)',
    );

    for (const entry of entries) {
      // Unique users are read from analytics_seen, never summed from counter
      // rows: two flushes by the same person must count once.
      counter.run(entry.guildId, 'hour', hour, entry.module, entry.action, entry.uses, 0);
      counter.run(entry.guildId, 'day', day, entry.module, entry.action, entry.uses, 0);
      for (const userId of entry.users) {
        seen.run(entry.guildId, day, entry.module, entry.action, userId);
        users += 1;
      }
    }
    db.exec('COMMIT');
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // The transaction may already be closed; the error below is the real one.
    }
    log.warn(`Could not flush analytics: ${error.message}`);
    return { rows: 0, users: 0 };
  }

  return { rows: entries.length, users };
}

/** Hourly rows live 14 days, daily rows and samples live one year. */
export function pruneAnalytics({ now = Date.now() } = {}) {
  const db = getDb();
  const hourCut = hourOf(now) - 14 * 86_400_000;
  const dayCut = dayOf(now) - 365 * 86_400_000;
  const sampleCut = now - 365 * 86_400_000;
  try {
    db.prepare("DELETE FROM analytics_counters WHERE period = 'hour' AND bucket < ?").run(hourCut);
    db.prepare("DELETE FROM analytics_counters WHERE period = 'day' AND bucket < ?").run(dayCut);
    db.prepare('DELETE FROM analytics_seen WHERE day < ?').run(dayCut);
    db.prepare('DELETE FROM analytics_samples WHERE at < ?').run(sampleCut);
  } catch (error) {
    log.warn(`Could not prune analytics: ${error.message}`);
  }
}

export function pendingAnalyticsCount() {
  return buffer.size;
}

/** Command name → one of the analytics modules. */
const COMMAND_MODULES = Object.freeze({
  shop: 'Economy', market: 'Economy', coins: 'Economy', claim: 'Economy', kit: 'Economy', auction: 'Economy', referral: 'Economy', bounty: 'Economy', streak: 'Economy',
  play: 'Games', challenge: 'Games', jackpot: 'Games', blackjack: 'Games', dice: 'Games', slots: 'Games', crash: 'Games', roulette: 'Games', plinko: 'Games', mines: 'Games',
  team: 'Teams', lfg: 'Teams', war: 'Teams', rival: 'Teams',
  poll: 'Polls', giveaway: 'Polls',
  wipe: 'RCON', server: 'RCON', status: 'RCON', rcon: 'RCON', killfeed: 'RCON', raid: 'RCON',
  link: 'Onboarding', onboarding: 'Onboarding', freeroles: 'Onboarding', verify: 'Onboarding', welcome: 'Onboarding',
  panels: 'Panels', 'deploy-panels': 'Panels', hub: 'Panels', embed: 'Panels', announcement: 'Panels', announcements: 'Panels', 
  'white-label': 'White-Label', brand: 'White-Label', templates: 'White-Label', template: 'White-Label',
  'vip-store': 'Store',
});

export function moduleForCommand(name) {
  return COMMAND_MODULES[String(name ?? '').toLowerCase()] ?? 'Panels';
}

export function moduleForComponent(handler) {
  const id = String(handler ?? '').toLowerCase();
  if (/^(lb|game|jackpot|bp|claim|shop|market|coin)/.test(id)) return 'Economy';
  if (/^(ticket|onboard|verify|welcome|link)/.test(id)) return 'Onboarding';
  if (/^(vip-store|vip-buy)/.test(id)) return 'Store';
  if (/^(team|lfg|war)/.test(id)) return 'Teams';
  if (/^(poll|giveaway)/.test(id)) return 'Polls';
  if (/^(wipe|rcon|server|status)/.test(id)) return 'RCON';
  if (/^(analytics|hub|panel|openpanel|nav)/.test(id)) return 'Panels';
  return 'Panels';
}
