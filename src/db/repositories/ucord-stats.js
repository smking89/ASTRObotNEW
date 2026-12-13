import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/**
 * Verified UCORD player stats.
 *
 * Two layers share one row shape: `wipe` resets when a new wipe starts, and
 * `lifetime` never resets. A reset copies the wipe rows into a summary first,
 * so the numbers are archived, not lost.
 */

const METRICS = Object.freeze({
  kills: 'kills',
  deaths: 'deaths',
  joins: 'joins',
  leaves: 'leaves',
  streak: 'streak',
  best_streak: 'best_streak',
  raid_events: 'raid_events',
  world_events: 'world_events',
  admin_events: 'admin_events',
});

const keyOf = (name) => String(name ?? '').trim().toLowerCase();

export const UCORD_STATS_LAYERS = Object.freeze(['wipe', 'lifetime']);

function hydrate(row) {
  if (!row) return null;
  const kills = Number(row.kills ?? 0);
  const deaths = Number(row.deaths ?? 0);
  return {
    ...row,
    kills,
    deaths,
    joins: Number(row.joins ?? 0),
    leaves: Number(row.leaves ?? 0),
    streak: Number(row.streak ?? 0),
    bestStreak: Number(row.best_streak ?? 0),
    raidEvents: Number(row.raid_events ?? 0),
    worldEvents: Number(row.world_events ?? 0),
    adminEvents: Number(row.admin_events ?? 0),
    kd: deaths === 0 ? kills : Number((kills / deaths).toFixed(2)),
  };
}

/**
 * Adds one counter (and an optional streak change) to one layer.
 * `counter` is checked against a fixed list, so the SQL column is never user
 * input.
 */
export function bumpPlayerStat({
  guildId,
  serverId = null,
  layer,
  playerName,
  wipeKey = null,
  counter = null,
  streakDelta = 0,
  resetStreak = false,
  at = Date.now(),
}) {
  if (!UCORD_STATS_LAYERS.includes(layer)) throw new Error(`unknown UCORD layer ${layer}`);
  const player = String(playerName ?? '').trim().slice(0, 100);
  if (!player) return false;
  const column = counter ? METRICS[counter] : null;
  if (counter && !column) throw new Error(`unknown UCORD counter ${counter}`);

  const db = getDb();
  const playerKey = keyOf(player);

  // Make sure the row exists, then change only the named counter. A death bump
  // must not add a kill, so no column is touched by the insert.
  db.prepare(
    `INSERT OR IGNORE INTO ucord_player_stats (
       guild_id, server_id, layer, player_key, player_name, wipe_key, first_at, last_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(String(guildId), serverId, layer, playerKey, player, wipeKey, at, at, at);

  const sets = ['player_name = ?', 'server_id = COALESCE(?, server_id)', 'wipe_key = ?', 'last_at = ?', 'updated_at = ?'];
  const values = [player, serverId, wipeKey, at, at];
  if (column) sets.unshift(`${column} = ${column} + 1`);
  if (resetStreak || streakDelta > 0) {
    sets.push('streak = CASE WHEN ? = 1 THEN 0 ELSE streak + ? END');
    values.push(resetStreak ? 1 : 0, resetStreak ? 0 : streakDelta);
    sets.push('best_streak = MAX(best_streak, CASE WHEN ? = 1 THEN 0 ELSE streak + ? END)');
    values.push(resetStreak ? 1 : 0, resetStreak ? 0 : streakDelta);
  }
  values.push(String(guildId), layer, playerKey);

  const row = db
    .prepare(`UPDATE ucord_player_stats SET ${sets.join(', ')} WHERE guild_id = ? AND layer = ? AND player_key = ?`)
    .run(...values);
  return Number(row.changes ?? 0) > 0;
}

/** One player's row for one layer, or null. */
export function getPlayerStat(guildId, playerName, { layer = 'lifetime', wipeKey = null } = {}) {
  const row = getDb()
    .prepare(
      `SELECT * FROM ucord_player_stats
        WHERE guild_id = ? AND layer = ? AND player_key = ?
          AND (? IS NULL OR wipe_key = ?)`,
    )
    .get(String(guildId), layer, keyOf(playerName), wipeKey, wipeKey);
  return hydrate(row);
}

/** Ranked rows for one metric. `kd` is sorted in JS because it is a ratio. */
export function topUcordPlayers(guildId, { layer = 'wipe', wipeKey = null, metric = 'kills', limit = 10 } = {}) {
  const sort = METRICS[metric] ?? 'kills';
  const rows = getDb()
    .prepare(
      `SELECT * FROM ucord_player_stats
        WHERE guild_id = ? AND layer = ? AND (? IS NULL OR wipe_key = ?)
        ORDER BY ${sort} DESC, player_name ASC
        LIMIT ?`,
    )
    .all(String(guildId), layer, wipeKey, wipeKey, Math.max(1, Math.min(25, Number(limit) || 10)))
    .map(hydrate);
  if (metric === 'kd') {
    rows.sort((a, b) => b.kd - a.kd || b.kills - a.kills || a.player_name.localeCompare(b.player_name));
  }
  return rows;
}

/** The wipe key the stats follow for this guild, or null before the first call. */
export function getUcordWipeKey(guildId) {
  return getDb().prepare('SELECT wipe_key FROM ucord_state WHERE guild_id = ?').get(String(guildId))?.wipe_key ?? null;
}

export function setUcordWipeKey(guildId, wipeKey, now = Date.now()) {
  getDb()
    .prepare(
      `INSERT INTO ucord_state (guild_id, wipe_key, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (guild_id) DO UPDATE SET wipe_key = excluded.wipe_key, updated_at = excluded.updated_at`,
    )
    .run(String(guildId), String(wipeKey), now);
}

/**
 * Copies the wipe layer into a summary row and clears it. Returns the number of
 * archived players. The unique index keeps one summary per wipe.
 */
export function archiveWipeLayer({ guildId, wipeKey, endedAt = Date.now() }) {
  const db = getDb();
  const rows = db
    .prepare('SELECT * FROM ucord_player_stats WHERE guild_id = ? AND layer = ?')
    .all(String(guildId), 'wipe')
    .map(hydrate);
  if (rows.length === 0) return 0;

  db.prepare(
    `INSERT OR IGNORE INTO ucord_wipe_summaries (id, guild_id, wipe_key, ended_at, players, payload, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(uniqueId('usm'), String(guildId), String(wipeKey), endedAt, rows.length, JSON.stringify(rows), endedAt);
  db.prepare('DELETE FROM ucord_player_stats WHERE guild_id = ? AND layer = ?').run(String(guildId), 'wipe');
  return rows.length;
}

export function listWipeSummaries(guildId, limit = 5) {
  return getDb()
    .prepare('SELECT * FROM ucord_wipe_summaries WHERE guild_id = ? ORDER BY ended_at DESC LIMIT ?')
    .all(String(guildId), Math.max(1, Math.min(20, Number(limit) || 5)))
    .map((row) => {
      let payload = [];
      try {
        payload = JSON.parse(row.payload);
      } catch {
        payload = [];
      }
      return { ...row, payload };
    });
}

/**
 * Claims one reward for one event. The insert is the idempotency guard: a
 * second call for the same event id returns false and pays nothing.
 */
export function claimUcordReward({ eventId, guildId, kind, amount = 0, now = Date.now() }) {
  return (
    getDb()
      .prepare(
        `INSERT OR IGNORE INTO ucord_reward_log (event_id, guild_id, kind, amount, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(String(eventId), String(guildId), String(kind), Number(amount) || 0, now).changes > 0
  );
}

export function listUcordRewards(guildId, limit = 10) {
  return getDb()
    .prepare('SELECT * FROM ucord_reward_log WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(String(guildId), Math.max(1, Math.min(50, Number(limit) || 10)));
}
