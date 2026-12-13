import { getDb } from '../db/index.js';
import { getPlayerStat, listWipeSummaries, topUcordPlayers } from '../db/repositories/ucord-stats.js';

/**
 * Read-only views of verified UCORD data for panels.
 *
 * Only confirmed RCON rows count. An NPC kill is stored but never counted as a
 * PvP kill. A missing table or a broken row returns zeros, so a panel never
 * breaks because telemetry has not started yet.
 */

const DAY_MS = 86_400_000;
const keyOf = (value) => String(value ?? '').trim().toLowerCase();

const zeroCounts = () => ({
  total: 0,
  kills: 0,
  deaths: 0,
  sessions: 0,
  raidEvents: 0,
  worldEvents: 0,
  adminEvents: 0,
});

const kd = (kills, deaths) => (Number(deaths) === 0 ? Number(kills) : Number((Number(kills) / Number(deaths)).toFixed(2)));

function countsFor(guildId, since = null) {
  const sinceSql = since ? 'AND occurred_at >= ?' : '';
  const params = since ? [String(guildId), Number(since)] : [String(guildId)];
  const rows = getDb()
    .prepare(
      `SELECT event_type,
              SUM(CASE WHEN event_type = 'player_kill' AND npc = 1 THEN 0 ELSE 1 END) AS count
         FROM ucord_events
        WHERE guild_id = ? AND verification = 'confirmed' ${sinceSql}
        GROUP BY event_type`,
    )
    .all(...params);

  const counts = zeroCounts();
  for (const row of rows) {
    const count = Number(row.count ?? 0);
    counts.total += count;
    if (row.event_type === 'player_kill') counts.kills += count;
    else if (row.event_type === 'player_death') counts.deaths += count;
    else if (row.event_type === 'player_connected') counts.sessions += count;
    else if (row.event_type === 'raid_damage') counts.raidEvents += count;
    else if (row.event_type === 'world_event') counts.worldEvents += count;
    else if (row.event_type === 'admin_action') counts.adminEvents += count;
  }

  // A PvP death is a confirmed kill where this player was the victim.
  const victims = getDb()
    .prepare(
      `SELECT COUNT(*) AS count FROM ucord_events
        WHERE guild_id = ? AND verification = 'confirmed' AND event_type = 'player_kill' AND npc = 0
          AND target_player_name IS NOT NULL ${sinceSql}`,
    )
    .get(...params);
  counts.deaths += Number(victims?.count ?? 0);
  return counts;
}

/** Seven-day and all-time verified activity, plus the current wipe boards. */
export function verifiedActivitySummary(guildId, { now = Date.now(), days = 7 } = {}) {
  const empty = {
    ...zeroCounts(),
    lastAt: null,
    allTime: zeroCounts(),
    topWipe: [],
    topLifetime: [],
    wipes: [],
  };
  try {
    const window = countsFor(guildId, now - Math.max(1, days) * DAY_MS);
    const allTime = countsFor(guildId);
    const latest = getDb()
      .prepare('SELECT MAX(occurred_at) AS at FROM ucord_events WHERE guild_id = ? AND verification = ?')
      .get(String(guildId), 'confirmed');

    let topWipe = [];
    let topLifetime = [];
    try {
      topWipe = topUcordPlayers(guildId, { layer: 'wipe', metric: 'kills', limit: 5 });
      topLifetime = topUcordPlayers(guildId, { layer: 'lifetime', metric: 'kills', limit: 5 });
    } catch {
      // The stats tables may not exist yet on an old database.
    }

    let wipes = [];
    try {
      wipes = listWipeSummaries(guildId, 3);
    } catch {
      wipes = [];
    }

    return { ...window, lastAt: latest?.at ? Number(latest.at) : null, allTime, topWipe, topLifetime, wipes };
  } catch {
    return empty;
  }
}

/**
 * One player's wipe and lifetime combat line. Always returns numbers, so a
 * caller can show zeros without a null check.
 */
export function playerCombatLine(guildId, gamertag) {
  const name = String(gamertag ?? '').trim();
  const line = {
    gamertag: name || null,
    wipeKills: 0,
    wipeDeaths: 0,
    wipeKd: 0,
    streak: 0,
    bestStreak: 0,
    lifetimeKills: 0,
    lifetimeDeaths: 0,
    lifetimeKd: 0,
    previousKills: 0,
    previousDeaths: 0,
    previousKd: 0,
    wipes: 0,
    lastAt: null,
  };
  if (!name) return line;

  try {
    const wipe = getPlayerStat(guildId, name, { layer: 'wipe' });
    const lifetime = getPlayerStat(guildId, name, { layer: 'lifetime' });
    if (wipe) {
      line.wipeKills = wipe.kills;
      line.wipeDeaths = wipe.deaths;
      line.wipeKd = kd(wipe.kills, wipe.deaths);
      line.streak = wipe.streak;
      line.bestStreak = wipe.bestStreak;
    }
    if (lifetime) {
      line.lifetimeKills = lifetime.kills;
      line.lifetimeDeaths = lifetime.deaths;
      line.lifetimeKd = kd(lifetime.kills, lifetime.deaths);
      line.lastAt = lifetime.last_at ? Number(lifetime.last_at) : null;
    }

    // Earlier wipes live in the summaries, so a trophy case survives a reset.
    for (const summary of listWipeSummaries(guildId, 20)) {
      const row = summary.payload.find((entry) => entry.player_key === keyOf(name));
      if (!row) continue;
      line.previousKills += Number(row.kills ?? 0);
      line.previousDeaths += Number(row.deaths ?? 0);
      line.wipes += 1;
    }
    line.previousKd = kd(line.previousKills, line.previousDeaths);
    return line;
  } catch {
    return line;
  }
}
