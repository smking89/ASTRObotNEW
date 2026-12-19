import { ValidationError } from '../core/errors.js';
import { getDb } from '../db/index.js';
import {
  customEventProblems,
  eventDef,
  eventStartBlockProblem,
  listCustomEventConfigs,
} from './custom-event-service.js';
import { startConfiguredEvent } from './event-lobby-service.js';
import { queryOnlineCount } from './event-scheduler.js';

export const DIRECTOR_DEFAULT_COOLDOWN = 20;
const ACTIVITY_WINDOW_MS = 30 * 60_000;

function clampInt(value, min, max, fallback) {
  const number = Math.trunc(Number(value));
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

export function getDirectorConfig(guildId) {
  const row = getDb().prepare('SELECT * FROM event_director WHERE guild_id = ?').get(String(guildId));
  if (!row) {
    return {
      guildId: String(guildId),
      enabled: false,
      cooldownMinutes: DIRECTOR_DEFAULT_COOLDOWN,
      minPlayers: 1,
      lastRunAt: 0,
      lastEventType: null,
      lastReason: null,
    };
  }
  return {
    guildId: String(row.guild_id),
    enabled: Boolean(row.enabled),
    cooldownMinutes: clampInt(row.cooldown_minutes, 5, 1440, DIRECTOR_DEFAULT_COOLDOWN),
    minPlayers: clampInt(row.min_players, 0, 100, 1),
    lastRunAt: Number(row.last_run_at) || 0,
    lastEventType: row.last_event_type ?? null,
    lastReason: row.last_reason ?? null,
  };
}

export function saveDirectorConfig(guildId, patch = {}, now = Date.now()) {
  const current = getDirectorConfig(guildId);
  const next = {
    enabled: patch.enabled === undefined ? current.enabled : Boolean(patch.enabled),
    cooldownMinutes: clampInt(patch.cooldownMinutes ?? current.cooldownMinutes, 5, 1440, current.cooldownMinutes),
    minPlayers: clampInt(patch.minPlayers ?? current.minPlayers, 0, 100, current.minPlayers),
  };
  getDb()
    .prepare(
      `INSERT INTO event_director
        (guild_id, enabled, cooldown_minutes, min_players, last_run_at, last_event_type, last_reason, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET
         enabled = excluded.enabled,
         cooldown_minutes = excluded.cooldown_minutes,
         min_players = excluded.min_players,
         updated_at = excluded.updated_at`,
    )
    .run(
      String(guildId),
      next.enabled ? 1 : 0,
      next.cooldownMinutes,
      next.minPlayers,
      current.lastRunAt,
      current.lastEventType,
      current.lastReason,
      Number(now),
    );
  return getDirectorConfig(guildId);
}

/**
 * Pure scoring for the Adaptive Event Director. Low population favors quick
 * solo-friendly events; raids and kill spikes favor combat events. The last
 * event type gets a penalty so the server rotates its content.
 */
export function chooseAdaptiveEventType({
  candidates = [],
  onlineCount = 0,
  recentKills = 0,
  recentRaidDamage = 0,
  lastEventType = null,
} = {}) {
  const scores = {};
  for (const type of candidates) {
    let score = 1;
    if (onlineCount <= 2) {
      if (type === 'treasure_hunt') score += 5;
      else if (type === 'timed_modifiers') score += 3;
      else if (type === 'shrinking_ring') score += 2;
      else if (type === 'vehicle_rally' || type === 'gun_game') score -= 2;
    } else if (onlineCount >= 8) {
      if (type === 'vehicle_rally' || type === 'gun_game') score += 4;
      else if (type === 'boss_madness') score += 3;
      else if (type === 'hot_zone') score += 2;
      else if (type === 'treasure_hunt') score -= 1;
    }
    if (recentRaidDamage >= 3) {
      if (type === 'hot_zone' || type === 'boss_madness') score += 4;
      else if (type === 'most_wanted') score += 3;
      else if (type === 'shrinking_ring') score += 1;
      else if (type === 'treasure_hunt') score -= 3;
    }
    if (recentKills >= 5) {
      if (type === 'hot_zone') score += 4;
      else if (type === 'gun_game' || type === 'boss_madness') score += 3;
      else if (type === 'most_wanted') score += 2;
      else if (type === 'treasure_hunt') score -= 2;
    }
    if (lastEventType && type === lastEventType) score -= 4;
    scores[type] = score;
  }
  const ranked = [...candidates].sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || a.localeCompare(b));
  const type = ranked[0] ?? null;
  if (!type) return { type: null, reason: 'No ready events.', scores };
  const signals = [];
  if (onlineCount <= 2) signals.push('low population');
  else if (onlineCount >= 8) signals.push('high population');
  if (recentRaidDamage >= 3) signals.push('recent raid activity');
  if (recentKills >= 5) signals.push('high kill activity');
  const reason = signals.length ? `Chose ${type} for ${signals.join(' and ')}.` : `Chose ${type} for steady activity.`;
  return { type, reason, scores };
}

function recentActivity(guildId, now) {
  const since = Number(now) - ACTIVITY_WINDOW_MS;
  try {
    const kills = Number(
      getDb()
        .prepare(
          "SELECT COUNT(*) AS count FROM ucord_events WHERE guild_id = ? AND occurred_at >= ? AND event_type = 'player_kill'",
        )
        .get(String(guildId), since)?.count ?? 0,
    );
    const raidDamage = Number(
      getDb()
        .prepare(
          "SELECT COUNT(*) AS count FROM ucord_events WHERE guild_id = ? AND occurred_at >= ? AND event_type = 'raid_damage'",
        )
        .get(String(guildId), since)?.count ?? 0,
    );
    return { recentKills: kills, recentRaidDamage: raidDamage };
  } catch {
    return { recentKills: 0, recentRaidDamage: 0 };
  }
}

/** One scheduler tick for every guild with the Adaptive Event Director on. */
export async function tickAdaptiveDirector({
  client = null,
  rconManager = null,
  now = Date.now(),
  onlineCount = null,
  forceGuildId = null,
} = {}) {
  let rows;
  try {
    rows = getDb()
      .prepare('SELECT * FROM event_director WHERE enabled = 1')
      .all()
      .filter((row) => !forceGuildId || String(row.guild_id) === String(forceGuildId));
  } catch {
    return { checked: 0, started: [] };
  }
  const started = [];
  for (const row of rows) {
    const guildId = String(row.guild_id);
    const config = getDirectorConfig(guildId);
    if (!config.enabled) continue;
    const forced = forceGuildId && String(forceGuildId) === guildId;
    if (!forced && config.lastRunAt > 0 && Number(now) < config.lastRunAt + config.cooldownMinutes * 60_000) continue;

    const allConfigs = listCustomEventConfigs(guildId);
    const ready = allConfigs.filter((entry) => {
      const def = eventDef(entry.type);
      if (!def || def.booth || !entry.enabled) return false;
      if (customEventProblems(entry.type, entry).length > 0) return false;
      return !eventStartBlockProblem(guildId, entry.type, entry);
    });
    if (ready.length === 0) continue;

    const online = await queryOnlineCount({ guildId, rconManager, onlineCount });
    if (online < config.minPlayers) continue;
    const activity = recentActivity(guildId, now);
    const choice = chooseAdaptiveEventType({
      candidates: ready.map((entry) => entry.type),
      onlineCount: online,
      recentKills: activity.recentKills,
      recentRaidDamage: activity.recentRaidDamage,
      lastEventType: config.lastEventType,
    });
    if (!choice.type) continue;

    try {
      const result = await startConfiguredEvent({
        guildId,
        type: choice.type,
        actorId: null,
        source: 'director',
        client,
        rconManager,
        now,
      });
      getDb()
        .prepare(
          `UPDATE event_director SET last_run_at = ?, last_event_type = ?, last_reason = ?, updated_at = ?
           WHERE guild_id = ?`,
        )
        .run(Number(now), choice.type, choice.reason.slice(0, 200), Number(now), guildId);
      started.push({ guildId, type: choice.type, reason: choice.reason, result });
    } catch (error) {
      if (error?.adminScopeBlocked) {
        getDb()
          .prepare('UPDATE event_director SET last_run_at = ?, updated_at = ? WHERE guild_id = ?')
          .run(Number(now), Number(now), guildId);
      }
    }
  }
  return { checked: rows.length, started };
}

export function directorProblems(guildId) {
  const config = getDirectorConfig(guildId);
  if (!config.enabled) return ['The Adaptive Event Director is off.'];
  const ready = listCustomEventConfigs(guildId).filter((entry) => {
    const def = eventDef(entry.type);
    return def && !def.booth && entry.enabled && customEventProblems(entry.type, entry).length === 0;
  });
  if (ready.length === 0) throw new ValidationError('The director needs at least one enabled, ready event.');
  return [];
}
