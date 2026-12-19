import { createHash } from 'node:crypto';
import { getDb, transaction } from '../db/index.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { getTeamForUser, listMembers } from '../db/repositories/teams.js';
import { uniqueId } from '../utils/random.js';
import { awardBadge } from './badge-service.js';
import { providerInfo } from './game-intelligence/providers.js';

/**
 * Astro Journey / Event Passport engine.
 *
 * Mission progress only comes from verified event records stored in
 * `journey_events`. The event id is the duplicate guard. Mission points live in
 * `journey_passports` and never touch the coin economy. Stamps and historical
 * records stay when a season ends or a mission expires.
 */

const log = createLogger('journey');
const DAY_MS = 86_400_000;
const WEEK_MS = 604_800_000;
const MAX_FUTURE_MS = 5 * 60_000;
const MAX_LEVELS = 200;
const MAX_TARGET = 1_000_000;
const MAX_POINTS = 1_000_000;
const MAX_SCOPE_SERVERS = 25;

const clampInt = (value, min, max, fallback = min) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(number)));
};

const clean = (value, max = 120) => {
  const text = String(value ?? '').trim();
  return text ? text.slice(0, max) : null;
};

const parseJson = (value, fallback) => {
  try {
    const parsed = JSON.parse(String(value ?? ''));
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
};

export const JOURNEY_RARITIES = Object.freeze([
  { id: 'bronze', label: 'Bronze', color: '#c47a3d' },
  { id: 'silver', label: 'Silver', color: '#cbd5e1' },
  { id: 'gold', label: 'Gold', color: '#facc15' },
  { id: 'platinum', label: 'Platinum', color: '#7dd3fc' },
  { id: 'holographic', label: 'Holographic', color: '#f0abfc' },
]);

export const JOURNEY_CATEGORIES = Object.freeze([
  { id: 'event', label: 'Event Card', page: 2 },
  { id: 'rally', label: 'Rally Card', page: 3 },
  { id: 'treasure', label: 'Treasure Card', page: 4 },
  { id: 'hot_zone', label: 'Hot Zone Card', page: 5 },
  { id: 'team', label: 'Team Card', page: 6 },
  { id: 'championship', label: 'Championship Card', page: 3 },
  { id: 'special_event', label: 'Special Event Card', page: 7 },
]);

export const JOURNEY_PAGES = Object.freeze([
  { page: 1, label: 'Season identity', categories: [] },
  { page: 2, label: 'Event participation', categories: ['event'] },
  { page: 3, label: 'Rally & competition', categories: ['rally', 'championship'] },
  { page: 4, label: 'Treasure & exploration', categories: ['treasure'] },
  { page: 5, label: 'Hot-zone & territory', categories: ['hot_zone'] },
  { page: 6, label: 'Team achievements', categories: ['team'] },
  { page: 7, label: 'Special & seasonal', categories: ['special_event'] },
]);

export const JOURNEY_EVENT_TYPES = Object.freeze({
  event_join: { label: 'Official event join', source: 'Custom event engine' },
  event_win: { label: 'Official event win', source: 'Custom event engine' },
  rally_join: { label: 'Vehicle rally join', source: 'Custom event engine' },
  rally_win: { label: 'Vehicle rally win', source: 'Custom event engine' },
  treasure_claim: { label: 'Treasure claim', source: 'Custom event engine' },
  hot_zone_kill: { label: 'Hot Zone kill inside the zone', source: 'Custom event engine' },
  boss_kill: { label: 'Boss kill', source: 'Custom event engine' },
});

export const JOURNEY_MISSION_TYPES = Object.freeze({
  event_complete: { label: 'Complete X events', eventType: 'event_join', supported: true },
  event_win: { label: 'Win X events', eventType: 'event_win', supported: true },
  rally_participate: { label: 'Participate in X rallies', eventType: 'rally_join', supported: true },
  rally_win: { label: 'Win X rallies', eventType: 'rally_win', supported: true },
  treasure_claim: { label: 'Claim X treasures', eventType: 'treasure_claim', supported: true },
  hot_zone_kill: { label: 'Score X Hot Zone kills', eventType: 'hot_zone_kill', supported: true },
  boss_kill: { label: 'Destroy X bosses', eventType: 'boss_kill', supported: true },
  team_objective: {
    label: 'Complete X team objectives',
    eventType: 'event_join',
    supported: true,
    flexible: true,
    teamMode: true,
  },
  tournament_placement: {
    label: 'Reach a tournament placement (1st place)',
    eventType: 'event_win',
    supported: true,
    minPlacement: 1,
  },
  mission_sequence: { label: 'Complete a sequence of missions', eventType: null, supported: true, sequence: true },
  limited_time: { label: 'Complete a limited-time challenge', eventType: 'event_join', supported: true, flexible: true },
  community_contribution: {
    label: 'Contribute to a community milestone',
    eventType: 'event_join',
    supported: true,
    flexible: true,
  },
  hot_zone_enter: {
    label: 'Enter X hot zones',
    supported: false,
    reason: 'Zone entry and exit tracking is not available yet. A kill inside a zone is not proof of entry or hold time.',
  },
  hot_zone_hold: {
    label: 'Hold a hot zone for X minutes',
    supported: false,
    reason: 'Zone occupancy over time is not tracked yet, so hold time cannot be verified.',
  },
  hot_zone_defend: {
    label: 'Defend a hot zone X times',
    supported: false,
    reason: 'Defence proof needs verified zone entry, exit and occupancy records that the bot does not collect yet.',
  },
});

export const JOURNEY_REWARD_TYPES = Object.freeze([
  { id: 'badge', label: 'Badge' },
  { id: 'title', label: 'Title' },
  { id: 'profile_frame', label: 'Profile frame' },
  { id: 'emblem', label: 'Emblem' },
  { id: 'animated_stamp', label: 'Animated stamp' },
  { id: 'nameplate', label: 'Nameplate' },
  { id: 'cosmetic', label: 'Cosmetic' },
  { id: 'role', label: 'Discord role' },
]);

const VERIFIED_SOURCES = new Set(['custom_event', 'rcon', 'console', 'admin_correction', 'gportal', 'nitrado']);

export const JOURNEY_UNSUPPORTED_FEATURES = Object.freeze([
  { id: 'hot_zone_enter', label: 'Enter X hot zones', reason: JOURNEY_MISSION_TYPES.hot_zone_enter.reason },
  { id: 'hot_zone_hold', label: 'Hold a hot zone for X minutes', reason: JOURNEY_MISSION_TYPES.hot_zone_hold.reason },
  { id: 'hot_zone_defend', label: 'Defend a hot zone X times', reason: JOURNEY_MISSION_TYPES.hot_zone_defend.reason },
  {
    id: 'tournament_placement_2_plus',
    label: 'Tournament placements below 1st place',
    reason: 'Event records verify the winner only, so 2nd and 3rd place cannot be rewarded until placement data exists.',
  },
  {
    id: 'gportal_unverified',
    label: 'GPORTAL live event feed',
    reason: 'The console adapter is ready, but no verified GPORTAL credentials or captured lines are connected in this install.',
  },
  {
    id: 'nitrado_unverified',
    label: 'Nitrado live event feed',
    reason: 'The console adapter is ready, but no verified Nitrado credentials or captured lines are connected in this install.',
  },
]);

export function supportedJourneyEvents() {
  return Object.entries(JOURNEY_EVENT_TYPES).map(([id, entry]) => ({ id, ...entry }));
}

export function supportedJourneyMissionTypes() {
  return Object.entries(JOURNEY_MISSION_TYPES)
    .filter(([, entry]) => entry.supported)
    .map(([id, entry]) => ({ id, ...entry }));
}

export function journeyProviderStatus() {
  return ['rcon', 'gportal', 'nitrado'].map((id) => {
    const provider = providerInfo(id);
    return {
      id,
      label: provider?.label ?? id,
      status: provider?.status ?? 'unknown',
      journeyReady: provider?.status === 'verified',
      note: provider?.note ?? null,
    };
  });
}

/* ── Settings and time windows ─────────────────────────────────────────── */

export function getJourneySettings(guildId) {
  const id = String(guildId);
  let row = getDb().prepare('SELECT * FROM journey_settings WHERE guild_id = ?').get(id);
  if (!row) {
    const now = Date.now();
    getDb()
      .prepare(
        `INSERT OR IGNORE INTO journey_settings
          (guild_id, enabled, daily_reset_minute, weekly_reset_day, utc_offset_minutes, retry_attempts, retry_minutes, updated_at)
         VALUES (?, 1, 0, 1, 0, 5, 5, ?)`,
      )
      .run(id, now);
    row = getDb().prepare('SELECT * FROM journey_settings WHERE guild_id = ?').get(id);
  }
  return {
    guildId: id,
    enabled: Boolean(row.enabled),
    dailyResetMinute: Number(row.daily_reset_minute) || 0,
    weeklyResetDay: Number(row.weekly_reset_day) || 0,
    utcOffsetMinutes: Number(row.utc_offset_minutes) || 0,
    retryAttempts: Number(row.retry_attempts) || 5,
    retryMinutes: Number(row.retry_minutes) || 5,
  };
}

export function saveJourneySettings(guildId, patch = {}, { actorId = null, now = Date.now() } = {}) {
  const current = getJourneySettings(guildId);
  const next = {
    enabled: patch.enabled === undefined ? current.enabled : Boolean(patch.enabled),
    dailyResetMinute: clampInt(patch.dailyResetMinute ?? current.dailyResetMinute, 0, 1439, current.dailyResetMinute),
    weeklyResetDay: clampInt(patch.weeklyResetDay ?? current.weeklyResetDay, 0, 6, current.weeklyResetDay),
    utcOffsetMinutes: clampInt(patch.utcOffsetMinutes ?? current.utcOffsetMinutes, -720, 840, current.utcOffsetMinutes),
    retryAttempts: clampInt(patch.retryAttempts ?? current.retryAttempts, 1, 10, current.retryAttempts),
    retryMinutes: clampInt(patch.retryMinutes ?? current.retryMinutes, 1, 120, current.retryMinutes),
  };
  getDb()
    .prepare(
      `UPDATE journey_settings
          SET enabled = ?, daily_reset_minute = ?, weekly_reset_day = ?, utc_offset_minutes = ?,
              retry_attempts = ?, retry_minutes = ?, updated_at = ?
        WHERE guild_id = ?`,
    )
    .run(
      next.enabled ? 1 : 0,
      next.dailyResetMinute,
      next.weeklyResetDay,
      next.utcOffsetMinutes,
      next.retryAttempts,
      next.retryMinutes,
      Number(now),
      String(guildId),
    );
  auditJourney({
    guildId,
    actorId,
    action: 'settings_updated',
    targetType: 'settings',
    targetId: String(guildId),
    before: current,
    after: next,
    now,
  });
  return getJourneySettings(guildId);
}

export function journeyPeriodKey(schedule, at = Date.now(), settings = {}) {
  const resetMinute = clampInt(settings.dailyResetMinute ?? 0, 0, 1439, 0);
  const offset = clampInt(settings.utcOffsetMinutes ?? 0, -720, 840, 0);
  if (schedule === 'daily' || schedule === 'weekly') {
    const shifted = Number(at) + offset * 60_000 - resetMinute * 60_000;
    if (schedule === 'daily') return `D${new Date(shifted).toISOString().slice(0, 10)}`;
    const date = new Date(shifted);
    const resetDay = clampInt(settings.weeklyResetDay ?? 1, 0, 6, 1);
    const diff = (date.getUTCDay() - resetDay + 7) % 7;
    const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - diff));
    return `W${start.toISOString().slice(0, 10)}`;
  }
  return 'season';
}

function missionPeriod(mission, at, settings) {
  if (mission.schedule === 'daily' || mission.schedule === 'weekly') {
    return journeyPeriodKey(mission.schedule, at, settings);
  }
  return 'season';
}

function missionWindowOpen(mission, at) {
  if (mission.availableFrom && Number(at) < Number(mission.availableFrom)) return false;
  if (mission.availableTo && Number(at) > Number(mission.availableTo)) return false;
  if (mission.expiresAt && Number(at) > Number(mission.expiresAt)) return false;
  return true;
}

/* ── Audit ─────────────────────────────────────────────────────────────── */

export function auditJourney({
  guildId,
  actorId = null,
  action,
  targetType = null,
  targetId = null,
  before = null,
  after = null,
  reason = null,
  now = Date.now(),
}) {
  getDb()
    .prepare(
      `INSERT INTO journey_audit_log
        (guild_id, actor_id, action, target_type, target_id, before_json, after_json, reason, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      String(guildId),
      actorId ? String(actorId) : null,
      String(action),
      targetType,
      targetId ? String(targetId) : null,
      before == null ? null : JSON.stringify(before),
      after == null ? null : JSON.stringify(after),
      reason ? String(reason).slice(0, 500) : null,
      Number(now),
    );
}

export function listJourneyAudit(guildId, { limit = 25 } = {}) {
  return getDb()
    .prepare('SELECT * FROM journey_audit_log WHERE guild_id = ? ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(String(guildId), clampInt(limit, 1, 100, 25))
    .map((row) => ({
      id: Number(row.id),
      guildId: row.guild_id,
      actorId: row.actor_id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      before: row.before_json ? parseJson(row.before_json, null) : null,
      after: row.after_json ? parseJson(row.after_json, null) : null,
      reason: row.reason,
      createdAt: Number(row.created_at),
    }));
}

/* ── Seasons ───────────────────────────────────────────────────────────── */

function seasonRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    seasonNumber: Number(row.season_number),
    name: row.name,
    theme: row.theme ?? '',
    description: row.description,
    artworkUrl: row.artwork_url,
    status: row.status,
    startAt: Number(row.start_at),
    endAt: Number(row.end_at),
    totalLevels: Number(row.total_levels),
    pointsPerLevel: Number(row.points_per_level),
    scope: row.scope,
    createdBy: row.created_by,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    publishedAt: row.published_at ? Number(row.published_at) : null,
    endedAt: row.ended_at ? Number(row.ended_at) : null,
    archivedAt: row.archived_at ? Number(row.archived_at) : null,
  };
}

function writeLevels(seasonId, totalLevels, pointsPerLevel, custom = null) {
  const db = getDb();
  db.prepare('DELETE FROM journey_season_levels WHERE season_id = ?').run(String(seasonId));
  const insert = db.prepare('INSERT INTO journey_season_levels (season_id, level, points_required) VALUES (?, ?, ?)');
  if (Array.isArray(custom) && custom.length > 0) {
    let last = -1;
    for (let level = 1; level <= totalLevels; level += 1) {
      const raw = Number(custom[level - 1]);
      let points = level === 1 ? 0 : Number.isFinite(raw) ? Math.max(0, Math.trunc(raw)) : pointsPerLevel * (level - 1);
      if (level === 1) points = 0;
      if (points <= last && level > 1) throw new ValidationError('Level point requirements must go up each level.');
      last = points;
      insert.run(String(seasonId), level, points);
    }
    return;
  }
  for (let level = 1; level <= totalLevels; level += 1) {
    insert.run(String(seasonId), level, pointsPerLevel * (level - 1));
  }
}

export function listJourneySeasons(guildId) {
  return getDb()
    .prepare('SELECT * FROM journey_seasons WHERE guild_id = ? ORDER BY season_number DESC, start_at DESC')
    .all(String(guildId))
    .map(seasonRow);
}

export function getJourneySeason(guildId, seasonId) {
  return seasonRow(
    getDb().prepare('SELECT * FROM journey_seasons WHERE guild_id = ? AND id = ?').get(String(guildId), String(seasonId)),
  );
}

export function getActiveJourneySeason(guildId, at = Date.now()) {
  return seasonRow(
    getDb()
      .prepare(
        `SELECT * FROM journey_seasons
          WHERE guild_id = ? AND status = 'active' AND start_at <= ? AND end_at >= ?
          ORDER BY season_number DESC LIMIT 1`,
      )
      .get(String(guildId), Number(at), Number(at)),
  );
}

export function resolveJourneySeason(guildId, seasonId = null, now = Date.now()) {
  if (seasonId) {
    const chosen = getJourneySeason(guildId, seasonId);
    if (chosen) return chosen;
  }
  const active = getActiveJourneySeason(guildId, now);
  if (active) return active;
  return seasonRow(
    getDb()
      .prepare(
        `SELECT * FROM journey_seasons
          WHERE guild_id = ? AND status IN ('ended', 'archived', 'paused', 'scheduled', 'draft')
          ORDER BY CASE status WHEN 'paused' THEN 0 WHEN 'scheduled' THEN 1 WHEN 'ended' THEN 2 WHEN 'archived' THEN 3 ELSE 4 END,
                   end_at DESC LIMIT 1`,
      )
      .get(String(guildId)),
  );
}

export function journeyLevelRows(seasonId) {
  return getDb()
    .prepare('SELECT level, points_required FROM journey_season_levels WHERE season_id = ? ORDER BY level ASC')
    .all(String(seasonId))
    .map((row) => ({ level: Number(row.level), pointsRequired: Number(row.points_required) }));
}

export function createJourneySeason({
  guildId,
  seasonNumber = null,
  name,
  theme = '',
  description = null,
  artworkUrl = null,
  startAt,
  endAt,
  totalLevels = 50,
  pointsPerLevel = 100,
  levelRequirements = null,
  actorId = null,
  now = Date.now(),
} = {}) {
  if (!guildId) throw new ValidationError('A guild id is required.');
  const cleanName = clean(name, 80);
  if (!cleanName || cleanName.length < 2) throw new ValidationError('Give the season a name of at least 2 characters.');
  const start = Number(startAt);
  const end = Number(endAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start <= 0 || end <= start) {
    throw new ValidationError('Season start and end dates must be valid, with the end after the start.');
  }
  const levels = clampInt(totalLevels ?? 50, 1, MAX_LEVELS, 50);
  const step = clampInt(pointsPerLevel ?? 100, 1, MAX_POINTS, 100);
  const db = getDb();
  let number = seasonNumber == null || seasonNumber === '' ? null : Math.trunc(Number(seasonNumber));
  if (number == null || !Number.isFinite(number) || number < 1) {
    const row = db
      .prepare('SELECT COALESCE(MAX(season_number), 0) AS top FROM journey_seasons WHERE guild_id = ?')
      .get(String(guildId));
    number = Number(row?.top ?? 0) + 1;
  }
  const duplicate = db
    .prepare('SELECT 1 AS found FROM journey_seasons WHERE guild_id = ? AND season_number = ?')
    .get(String(guildId), number);
  if (duplicate) throw new ValidationError(`Season number ${number} already exists on this server.`);

  const id = uniqueId('jseason');
  transaction(() => {
    db.prepare(
      `INSERT INTO journey_seasons
        (id, guild_id, season_number, name, theme, description, artwork_url, status, start_at, end_at,
         total_levels, points_per_level, scope, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, 'guild', ?, ?, ?)`,
    ).run(
      id,
      String(guildId),
      number,
      cleanName,
      clean(theme, 80) ?? '',
      clean(description, 600),
      clean(artworkUrl, 400),
      start,
      end,
      levels,
      step,
      actorId ? String(actorId) : null,
      Number(now),
      Number(now),
    );
    writeLevels(id, levels, step, levelRequirements);
  });
  const created = getJourneySeason(guildId, id);
  auditJourney({
    guildId,
    actorId,
    action: 'season_created',
    targetType: 'season',
    targetId: id,
    after: created,
    now,
  });
  return created;
}

export function updateJourneySeason({ guildId, seasonId, patch = {}, actorId = null, now = Date.now() } = {}) {
  const current = getJourneySeason(guildId, seasonId);
  if (!current) throw new ValidationError('That season does not exist.');
  if (current.status === 'archived') throw new ValidationError('Archived seasons cannot be edited.');
  const next = {
    name: patch.name !== undefined ? clean(patch.name, 80) : current.name,
    theme: patch.theme !== undefined ? clean(patch.theme, 80) ?? '' : current.theme,
    description: patch.description !== undefined ? clean(patch.description, 600) : current.description,
    artworkUrl: patch.artworkUrl !== undefined ? clean(patch.artworkUrl, 400) : current.artworkUrl,
    startAt: patch.startAt !== undefined ? Number(patch.startAt) : current.startAt,
    endAt: patch.endAt !== undefined ? Number(patch.endAt) : current.endAt,
    totalLevels: patch.totalLevels !== undefined ? clampInt(patch.totalLevels, 1, MAX_LEVELS, current.totalLevels) : current.totalLevels,
    pointsPerLevel:
      patch.pointsPerLevel !== undefined ? clampInt(patch.pointsPerLevel, 1, MAX_POINTS, current.pointsPerLevel) : current.pointsPerLevel,
  };
  if (!next.name || next.name.length < 2) throw new ValidationError('Give the season a name of at least 2 characters.');
  if (!Number.isFinite(next.startAt) || !Number.isFinite(next.endAt) || next.endAt <= next.startAt) {
    throw new ValidationError('Season start and end dates must be valid, with the end after the start.');
  }
  if (
    ['active', 'scheduled'].includes(current.status) &&
    (next.startAt !== current.startAt || next.endAt !== current.endAt)
  ) {
    const clash = overlappingSeason(guildId, seasonId, next.startAt, next.endAt);
    if (clash) {
      throw new ValidationError(`Season **${clash.name}** already covers these dates. Pause or end it before you edit ${next.name}.`);
    }
  }
  const previousLevels = journeyLevelRows(seasonId);
  const levelsChanged = next.totalLevels !== current.totalLevels || next.pointsPerLevel !== current.pointsPerLevel;
  transaction(() => {
    getDb()
      .prepare(
        `UPDATE journey_seasons
            SET name = ?, theme = ?, description = ?, artwork_url = ?, start_at = ?, end_at = ?,
                total_levels = ?, points_per_level = ?, updated_at = ?
          WHERE guild_id = ? AND id = ?`,
      )
      .run(
        next.name,
        next.theme,
        next.description,
        next.artworkUrl,
        next.startAt,
        next.endAt,
        next.totalLevels,
        next.pointsPerLevel,
        Number(now),
        String(guildId),
        String(seasonId),
      );
    if (levelsChanged) {
      const custom = patch.levelRequirements ?? null;
      if (patch.levelRequirements === null && previousLevels.length === next.totalLevels) {
        // Keep custom thresholds when the admin only changes the name or dates.
        const keep = previousLevels.map((entry) => entry.pointsRequired);
        writeLevels(seasonId, next.totalLevels, next.pointsPerLevel, keep);
      } else {
        writeLevels(seasonId, next.totalLevels, next.pointsPerLevel, custom);
      }
    } else if (Array.isArray(patch.levelRequirements)) {
      writeLevels(seasonId, next.totalLevels, next.pointsPerLevel, patch.levelRequirements);
    }
  });
  const updated = getJourneySeason(guildId, seasonId);
  auditJourney({ guildId, actorId, action: 'season_updated', targetType: 'season', targetId: seasonId, before: current, after: updated, now });
  return updated;
}

function overlappingSeason(guildId, seasonId, startAt, endAt) {
  return getDb()
    .prepare(
      `SELECT * FROM journey_seasons
        WHERE guild_id = ? AND id <> ? AND scope = 'guild'
          AND status IN ('active', 'scheduled')
          AND start_at < ? AND end_at > ?
        LIMIT 1`,
    )
    .get(String(guildId), String(seasonId), Number(endAt), Number(startAt));
}

export function publishJourneySeason({ guildId, seasonId, actorId = null, now = Date.now() } = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('That season does not exist.');
  if (season.status === 'archived' || season.status === 'ended') throw new ValidationError('That season is already finished.');
  if (Number(season.endAt) <= Number(now)) throw new ValidationError('The season end date is already in the past.');
  const clash = overlappingSeason(guildId, season.id, season.startAt, season.endAt);
  if (clash) {
    throw new ValidationError(
      `Season **${clash.name}** already covers these dates. Pause or end it before you publish ${season.name}.`,
    );
  }
  const status = Number(season.startAt) <= Number(now) ? 'active' : 'scheduled';
  getDb()
    .prepare(
      `UPDATE journey_seasons SET status = ?, published_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?`,
    )
    .run(status, Number(now), Number(now), String(guildId), String(seasonId));
  const updated = getJourneySeason(guildId, seasonId);
  auditJourney({ guildId, actorId, action: 'season_published', targetType: 'season', targetId: seasonId, before: season, after: updated, now });
  return updated;
}

export function pauseJourneySeason({ guildId, seasonId, actorId = null, now = Date.now() } = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('That season does not exist.');
  if (season.status !== 'active') throw new ValidationError('Only an active season can be paused.');
  getDb().prepare("UPDATE journey_seasons SET status = 'paused', updated_at = ? WHERE guild_id = ? AND id = ?").run(Number(now), String(guildId), String(seasonId));
  const updated = getJourneySeason(guildId, seasonId);
  auditJourney({ guildId, actorId, action: 'season_paused', targetType: 'season', targetId: seasonId, before: season, after: updated, now });
  return updated;
}

export function resumeJourneySeason({ guildId, seasonId, actorId = null, now = Date.now() } = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('That season does not exist.');
  if (season.status !== 'paused') throw new ValidationError('Only a paused season can resume.');
  if (Number(season.endAt) <= Number(now)) throw new ValidationError('That season has already passed its end date. End it and start a new season.');
  getDb().prepare("UPDATE journey_seasons SET status = 'active', updated_at = ? WHERE guild_id = ? AND id = ?").run(Number(now), String(guildId), String(seasonId));
  const updated = getJourneySeason(guildId, seasonId);
  auditJourney({ guildId, actorId, action: 'season_resumed', targetType: 'season', targetId: seasonId, before: season, after: updated, now });
  return updated;
}

export function endJourneySeason({ guildId, seasonId, actorId = null, now = Date.now(), archive = false } = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('That season does not exist.');
  if (!['active', 'paused', 'scheduled'].includes(season.status)) throw new ValidationError('That season is already finished.');
  const status = archive ? 'archived' : 'ended';
  transaction(() => {
    getDb()
      .prepare('UPDATE journey_seasons SET status = ?, ended_at = ?, archived_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?')
      .run(status, Number(now), archive ? Number(now) : null, Number(now), String(guildId), String(seasonId));
    getDb()
      .prepare("UPDATE journey_passports SET status = 'archived', archived_at = ?, updated_at = ? WHERE guild_id = ? AND season_id = ?")
      .run(Number(now), Number(now), String(guildId), String(seasonId));
  });
  const updated = getJourneySeason(guildId, seasonId);
  auditJourney({ guildId, actorId, action: archive ? 'season_archived' : 'season_ended', targetType: 'season', targetId: seasonId, before: season, after: updated, now });
  return updated;
}

export function archiveJourneySeason({ guildId, seasonId, actorId = null, now = Date.now() } = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('That season does not exist.');
  if (season.status === 'archived') return season;
  if (season.status !== 'ended') throw new ValidationError('End the season before you archive it.');
  getDb()
    .prepare("UPDATE journey_seasons SET status = 'archived', archived_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?")
    .run(Number(now), Number(now), String(guildId), String(seasonId));
  const updated = getJourneySeason(guildId, seasonId);
  auditJourney({ guildId, actorId, action: 'season_archived', targetType: 'season', targetId: seasonId, before: season, after: updated, now });
  return updated;
}

export function tickJourneySeasons({ now = Date.now() } = {}) {
  const db = getDb();
  const started = [];
  const ended = [];
  const due = db.prepare("SELECT * FROM journey_seasons WHERE status = 'scheduled' AND start_at <= ? ORDER BY start_at ASC").all(Number(now));
  for (const row of due) {
    const active = db
      .prepare("SELECT id FROM journey_seasons WHERE guild_id = ? AND status = 'active' AND id <> ? LIMIT 1")
      .get(row.guild_id, row.id);
    if (active) continue;
    if (Number(row.end_at) <= Number(now)) {
      db.prepare("UPDATE journey_seasons SET status = 'ended', ended_at = ?, updated_at = ? WHERE id = ?").run(Number(now), Number(now), row.id);
      ended.push(row.id);
      continue;
    }
    db.prepare("UPDATE journey_seasons SET status = 'active', updated_at = ? WHERE id = ?").run(Number(now), row.id);
    started.push(row.id);
  }
  const finished = db.prepare("SELECT * FROM journey_seasons WHERE status = 'active' AND end_at <= ?").all(Number(now));
  for (const row of finished) {
    endJourneySeason({ guildId: row.guild_id, seasonId: row.id, actorId: 'system', now });
    ended.push(row.id);
  }
  return { started, ended };
}

/* ── Missions ──────────────────────────────────────────────────────────── */

function missionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    seasonId: row.season_id,
    category: row.category,
    title: row.title,
    description: row.description,
    requirementText: row.requirement_text,
    missionType: row.mission_type,
    eventType: row.event_type,
    target: Number(row.target),
    points: Number(row.points),
    rarity: row.rarity,
    schedule: row.schedule,
    cardArt: row.card_art,
    serverScope: parseJson(row.server_scope, []),
    teamMode: Boolean(row.team_mode),
    sequence: parseJson(row.sequence_json, []),
    minPlacement: row.min_placement ? Number(row.min_placement) : null,
    catchUp: Boolean(row.catch_up),
    enabled: Boolean(row.enabled),
    availableFrom: row.available_from ? Number(row.available_from) : null,
    availableTo: row.available_to ? Number(row.available_to) : null,
    expiresAt: row.expires_at ? Number(row.expires_at) : null,
    createdBy: row.created_by,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listJourneyMissions(guildId, { seasonId = null, includeDisabled = true } = {}) {
  const rows = seasonId
    ? getDb()
        .prepare('SELECT * FROM journey_missions WHERE guild_id = ? AND season_id = ? ORDER BY created_at ASC')
        .all(String(guildId), String(seasonId))
    : getDb().prepare('SELECT * FROM journey_missions WHERE guild_id = ? ORDER BY created_at ASC').all(String(guildId));
  return rows.map(missionRow).filter((mission) => includeDisabled || mission.enabled);
}

export function getJourneyMission(guildId, missionId) {
  return missionRow(
    getDb().prepare('SELECT * FROM journey_missions WHERE guild_id = ? AND id = ?').get(String(guildId), String(missionId)),
  );
}

function cleanMissionFields(input, { guildId, seasonId, selfId = null } = {}) {
  const missionType = String(input.missionType ?? '');
  const typeDef = JOURNEY_MISSION_TYPES[missionType];
  if (!typeDef) throw new ValidationError('Choose a mission type.');
  if (!typeDef.supported) throw new ValidationError(typeDef.reason ?? 'That mission type cannot be verified yet.');
  const category = String(input.category ?? '');
  if (!JOURNEY_CATEGORIES.some((entry) => entry.id === category)) throw new ValidationError('Choose a valid card category.');
  const rarity = String(input.rarity ?? 'bronze');
  if (!JOURNEY_RARITIES.some((entry) => entry.id === rarity)) throw new ValidationError('Choose a valid card rarity.');
  const schedule = String(input.schedule ?? 'season');
  if (!['daily', 'weekly', 'season', 'limited'].includes(schedule)) throw new ValidationError('Choose a valid mission schedule.');
  if (schedule === 'limited' && !input.expiresAt) throw new ValidationError('Limited-time missions need an expiration date.');
  const title = clean(input.title, 80);
  if (!title || title.length < 2) throw new ValidationError('Give the mission a title of at least 2 characters.');

  let eventType = null;
  if (typeDef.eventType) {
    eventType = typeDef.flexible ? String(input.eventType ?? typeDef.eventType) : typeDef.eventType;
    if (!JOURNEY_EVENT_TYPES[eventType]) throw new ValidationError('Choose an event type with a working verification source.');
  }
  if (typeDef.sequence) eventType = null;

  const target = clampInt(input.target ?? 1, 1, MAX_TARGET, 1);
  const points = clampInt(input.points ?? 100, 0, MAX_POINTS, 100);
  const teamMode = typeDef.teamMode ? true : Boolean(input.teamMode);
  const minPlacement = typeDef.minPlacement ?? null;
  if (typeDef.minPlacement && input.minPlacement != null && Number(input.minPlacement) !== Number(typeDef.minPlacement)) {
    throw new ValidationError('Only first-place results are verified, so other placements are not supported yet.');
  }

  let sequence = [];
  if (typeDef.sequence) {
    sequence = [...new Set((Array.isArray(input.sequence) ? input.sequence : []).map((value) => String(value)).filter(Boolean))];
    if (sequence.length === 0) throw new ValidationError('Pick at least one mission for the sequence.');
    if (selfId && sequence.includes(String(selfId))) throw new ValidationError('A sequence cannot include itself.');
    for (const id of sequence) {
      const child = getJourneyMission(guildId, id);
      if (!child || child.seasonId !== String(seasonId)) throw new ValidationError('A sequence mission must use missions from the same season.');
      if (child.missionType === 'mission_sequence') throw new ValidationError('Sequences cannot nest inside other sequences.');
    }
  }

  const serverScope = [...new Set((Array.isArray(input.serverScope) ? input.serverScope : []).map((value) => clean(value, 64)).filter(Boolean))].slice(
    0,
    MAX_SCOPE_SERVERS,
  );
  const availableFrom = input.availableFrom == null || input.availableFrom === '' ? null : Number(input.availableFrom);
  const availableTo = input.availableTo == null || input.availableTo === '' ? null : Number(input.availableTo);
  const expiresAt = input.expiresAt == null || input.expiresAt === '' ? null : Number(input.expiresAt);
  for (const [label, value] of [
    ['start', availableFrom],
    ['end', availableTo],
    ['expiry', expiresAt],
  ]) {
    if (value != null && !Number.isFinite(value)) throw new ValidationError(`The mission ${label} date is not valid.`);
  }
  if (availableFrom && availableTo && availableTo <= availableFrom) {
    throw new ValidationError('The mission end date must be after the start date.');
  }

  const duplicate = getDb()
    .prepare('SELECT id FROM journey_missions WHERE guild_id = ? AND season_id = ? AND LOWER(title) = LOWER(?) AND id <> ? LIMIT 1')
    .get(String(guildId), String(seasonId), title, String(selfId ?? ''));
  if (duplicate) throw new ValidationError('A mission with that title already exists in this season.');

  return {
    category,
    title,
    description: clean(input.description, 500),
    requirementText: clean(input.requirementText, 200) ?? `${target} verified completion(s)`,
    missionType,
    eventType,
    target,
    points,
    rarity,
    schedule,
    cardArt: clean(input.cardArt, 40) ?? category,
    serverScope,
    teamMode,
    sequence,
    minPlacement,
    catchUp: Boolean(input.catchUp),
    enabled: input.enabled === undefined ? true : Boolean(input.enabled),
    availableFrom,
    availableTo,
    expiresAt,
  };
}

export function createJourneyMission({ guildId, seasonId, actorId = null, now = Date.now(), ...input } = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('Choose a season first.');
  if (season.status === 'archived') throw new ValidationError('Archived seasons cannot get new missions.');
  const fields = cleanMissionFields(input, { guildId, seasonId });
  const id = uniqueId('jmission');
  getDb()
    .prepare(
      `INSERT INTO journey_missions
        (id, guild_id, season_id, category, title, description, requirement_text, mission_type, event_type,
         target, points, rarity, schedule, card_art, server_scope, team_mode, sequence_json, min_placement,
         catch_up, enabled, available_from, available_to, expires_at, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      String(guildId),
      String(seasonId),
      fields.category,
      fields.title,
      fields.description,
      fields.requirementText,
      fields.missionType,
      fields.eventType,
      fields.target,
      fields.points,
      fields.rarity,
      fields.schedule,
      fields.cardArt,
      JSON.stringify(fields.serverScope),
      fields.teamMode ? 1 : 0,
      JSON.stringify(fields.sequence),
      fields.minPlacement,
      fields.catchUp ? 1 : 0,
      fields.enabled ? 1 : 0,
      fields.availableFrom,
      fields.availableTo,
      fields.expiresAt,
      actorId ? String(actorId) : null,
      Number(now),
      Number(now),
    );
  const created = getJourneyMission(guildId, id);
  auditJourney({ guildId, actorId, action: 'mission_created', targetType: 'mission', targetId: id, after: created, now });
  return created;
}

export function updateJourneyMission({ guildId, missionId, patch = {}, actorId = null, now = Date.now() } = {}) {
  const current = getJourneyMission(guildId, missionId);
  if (!current) throw new ValidationError('That mission does not exist.');
  const season = getJourneySeason(guildId, current.seasonId);
  if (season?.status === 'archived') throw new ValidationError('Archived seasons cannot be edited.');
  const merged = {
    category: patch.category ?? current.category,
    title: patch.title ?? current.title,
    description: patch.description !== undefined ? patch.description : current.description,
    requirementText: patch.requirementText ?? current.requirementText,
    missionType: patch.missionType ?? current.missionType,
    eventType: patch.eventType !== undefined ? patch.eventType : current.eventType,
    target: patch.target ?? current.target,
    points: patch.points ?? current.points,
    rarity: patch.rarity ?? current.rarity,
    schedule: patch.schedule ?? current.schedule,
    cardArt: patch.cardArt ?? current.cardArt,
    serverScope: patch.serverScope ?? current.serverScope,
    teamMode: patch.teamMode !== undefined ? patch.teamMode : current.teamMode,
    sequence: patch.sequence ?? current.sequence,
    minPlacement: patch.minPlacement !== undefined ? patch.minPlacement : current.minPlacement,
    catchUp: patch.catchUp !== undefined ? patch.catchUp : current.catchUp,
    enabled: patch.enabled !== undefined ? patch.enabled : current.enabled,
    availableFrom: patch.availableFrom !== undefined ? patch.availableFrom : current.availableFrom,
    availableTo: patch.availableTo !== undefined ? patch.availableTo : current.availableTo,
    expiresAt: patch.expiresAt !== undefined ? patch.expiresAt : current.expiresAt,
  };
  // If the type changes, its fixed event type must win over the old one.
  const newType = JOURNEY_MISSION_TYPES[merged.missionType];
  if (newType && !newType.flexible) merged.eventType = newType.eventType;
  const fields = cleanMissionFields(merged, { guildId, seasonId: current.seasonId, selfId: current.id });
  getDb()
    .prepare(
      `UPDATE journey_missions
          SET category = ?, title = ?, description = ?, requirement_text = ?, mission_type = ?, event_type = ?,
              target = ?, points = ?, rarity = ?, schedule = ?, card_art = ?, server_scope = ?, team_mode = ?,
              sequence_json = ?, min_placement = ?, catch_up = ?, enabled = ?, available_from = ?, available_to = ?,
              expires_at = ?, updated_at = ?
        WHERE guild_id = ? AND id = ?`,
    )
    .run(
      fields.category,
      fields.title,
      fields.description,
      fields.requirementText,
      fields.missionType,
      fields.eventType,
      fields.target,
      fields.points,
      fields.rarity,
      fields.schedule,
      fields.cardArt,
      JSON.stringify(fields.serverScope),
      fields.teamMode ? 1 : 0,
      JSON.stringify(fields.sequence),
      fields.minPlacement,
      fields.catchUp ? 1 : 0,
      fields.enabled ? 1 : 0,
      fields.availableFrom,
      fields.availableTo,
      fields.expiresAt,
      Number(now),
      String(guildId),
      String(missionId),
    );
  const updated = getJourneyMission(guildId, missionId);
  auditJourney({ guildId, actorId, action: 'mission_updated', targetType: 'mission', targetId: missionId, before: current, after: updated, now });
  return updated;
}

export function duplicateJourneyMission({ guildId, missionId, actorId = null, now = Date.now() } = {}) {
  const source = getJourneyMission(guildId, missionId);
  if (!source) throw new ValidationError('That mission does not exist.');
  let title = `${source.title} copy`.slice(0, 80);
  let counter = 2;
  while (getDb().prepare('SELECT 1 AS found FROM journey_missions WHERE guild_id = ? AND season_id = ? AND LOWER(title) = LOWER(?)').get(String(guildId), source.seasonId, title)) {
    title = `${source.title} copy ${counter}`.slice(0, 80);
    counter += 1;
  }
  const created = createJourneyMission({
    guildId,
    seasonId: source.seasonId,
    actorId,
    now,
    ...source,
    title,
    enabled: false,
  });
  auditJourney({ guildId, actorId, action: 'mission_duplicated', targetType: 'mission', targetId: created.id, before: source, after: created, now });
  return created;
}

export function deleteJourneyMission({ guildId, missionId, actorId = null, now = Date.now() } = {}) {
  const mission = getJourneyMission(guildId, missionId);
  if (!mission) throw new ValidationError('That mission does not exist.');
  const used =
    Number(getDb().prepare('SELECT COUNT(*) AS count FROM journey_mission_completions WHERE guild_id = ? AND mission_id = ?').get(String(guildId), String(missionId))?.count ?? 0) +
    Number(getDb().prepare('SELECT COUNT(*) AS count FROM journey_mission_progress WHERE guild_id = ? AND mission_id = ?').get(String(guildId), String(missionId))?.count ?? 0) +
    Number(getDb().prepare('SELECT COUNT(*) AS count FROM journey_stamps WHERE guild_id = ? AND mission_id = ?').get(String(guildId), String(missionId))?.count ?? 0);
  if (used > 0) throw new ValidationError('That mission has player progress or stamps. Disable it instead to keep the history.');
  const usedBySequence = getDb()
    .prepare("SELECT id, title, sequence_json FROM journey_missions WHERE guild_id = ? AND season_id = ? AND mission_type = 'mission_sequence' AND id <> ?")
    .all(String(guildId), String(mission.seasonId), String(missionId))
    .find((row) => {
      const sequence = parseJson(row.sequence_json, []);
      return Array.isArray(sequence) && sequence.includes(String(missionId));
    });
  if (usedBySequence) {
    throw new ValidationError(`That mission is part of sequence **${usedBySequence.title}**. Remove it from the sequence first.`);
  }
  getDb().prepare('DELETE FROM journey_missions WHERE guild_id = ? AND id = ?').run(String(guildId), String(missionId));
  auditJourney({ guildId, actorId, action: 'mission_deleted', targetType: 'mission', targetId: missionId, before: mission, now });
  return mission;
}

export function setJourneyMissionEnabled({ guildId, missionId, enabled, actorId = null, now = Date.now() } = {}) {
  const current = getJourneyMission(guildId, missionId);
  if (!current) throw new ValidationError('That mission does not exist.');
  const next = enabled === undefined ? !current.enabled : Boolean(enabled);
  getDb().prepare('UPDATE journey_missions SET enabled = ?, updated_at = ? WHERE guild_id = ? AND id = ?').run(next ? 1 : 0, Number(now), String(guildId), String(missionId));
  const updated = getJourneyMission(guildId, missionId);
  auditJourney({ guildId, actorId, action: next ? 'mission_enabled' : 'mission_disabled', targetType: 'mission', targetId: missionId, before: current, after: updated, now });
  return updated;
}

/* ── Passports, levels and stamps ──────────────────────────────────────── */

function passportRow(row) {
  if (!row) return null;
  return {
    guildId: row.guild_id,
    seasonId: row.season_id,
    userId: row.user_id,
    passportNo: row.passport_no,
    points: Number(row.points),
    level: Number(row.level),
    completedMissions: Number(row.completed_missions),
    status: row.status,
    issuedAt: Number(row.issued_at),
    updatedAt: Number(row.updated_at),
    archivedAt: row.archived_at ? Number(row.archived_at) : null,
  };
}

function passportNumber(guildId, season, userId) {
  const hash = createHash('sha1').update(`${guildId}:${season.id}:${userId}`).digest('hex').slice(0, 8).toUpperCase();
  return `AJ-${String(season.seasonNumber).padStart(2, '0')}-${hash}`;
}

export function getJourneyPassport(guildId, seasonId, userId) {
  return passportRow(
    getDb()
      .prepare('SELECT * FROM journey_passports WHERE guild_id = ? AND season_id = ? AND user_id = ?')
      .get(String(guildId), String(seasonId), String(userId)),
  );
}

export function ensureJourneyPassport({ guildId, season, userId, now = Date.now() }) {
  if (!season) throw new ValidationError('A season is required.');
  const existing = getJourneyPassport(guildId, season.id, userId);
  if (existing) return existing;
  const number = passportNumber(guildId, season, userId);
  getDb()
    .prepare(
      `INSERT OR IGNORE INTO journey_passports
        (guild_id, season_id, user_id, passport_no, points, level, completed_missions, status, issued_at, updated_at)
       VALUES (?, ?, ?, ?, 0, 1, 0, 'active', ?, ?)`,
    )
    .run(String(guildId), String(season.id), String(userId), number, Number(now), Number(now));
  return getJourneyPassport(guildId, season.id, userId);
}

export function levelForPoints(seasonId, points) {
  const rows = journeyLevelRows(seasonId);
  let level = 1;
  for (const row of rows) {
    if (Number(points) >= row.pointsRequired) level = row.level;
    else break;
  }
  return level;
}

function levelProgress(seasonId, points) {
  const rows = journeyLevelRows(seasonId);
  const totalLevels = rows.length > 0 ? rows[rows.length - 1].level : 1;
  let level = 1;
  for (const row of rows) {
    if (Number(points) >= row.pointsRequired) level = row.level;
    else break;
  }
  const current = rows.find((row) => row.level === level)?.pointsRequired ?? 0;
  const next = rows.find((row) => row.level === level + 1)?.pointsRequired ?? null;
  return {
    level,
    totalLevels,
    intoLevel: Math.max(0, Number(points) - current),
    needed: next == null ? 0 : Math.max(1, next - current),
    nextLevelAt: next,
  };
}

export function listJourneyStamps({ guildId, userId, seasonId, category = null }) {
  const rows = category
    ? getDb()
        .prepare('SELECT * FROM journey_stamps WHERE guild_id = ? AND user_id = ? AND season_id = ? AND category = ? ORDER BY awarded_at DESC')
        .all(String(guildId), String(userId), String(seasonId), String(category))
    : getDb()
        .prepare('SELECT * FROM journey_stamps WHERE guild_id = ? AND user_id = ? AND season_id = ? ORDER BY awarded_at DESC')
        .all(String(guildId), String(userId), String(seasonId));
  return rows.map((row) => ({
    id: row.id,
    guildId: row.guild_id,
    seasonId: row.season_id,
    userId: row.user_id,
    missionId: row.mission_id,
    eventId: row.event_id,
    periodKey: row.period_key,
    name: row.name,
    category: row.category,
    rarity: row.rarity,
    stampKey: row.stamp_key,
    awardedAt: Number(row.awarded_at),
  }));
}

export function countJourneyStamps(guildId, userId, seasonId) {
  return listJourneyStamps({ guildId, userId, seasonId }).length;
}

/* ── Rewards ───────────────────────────────────────────────────────────── */

function rewardRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    seasonId: row.season_id,
    level: Number(row.level),
    name: row.name,
    rewardType: row.reward_type,
    rewardValue: row.reward_value,
    description: row.description,
    enabled: Boolean(row.enabled),
    createdAt: Number(row.created_at),
  };
}

function claimRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    seasonId: row.season_id,
    userId: row.user_id,
    rewardKey: row.reward_key,
    rewardId: row.reward_id,
    source: row.source,
    rewardType: row.reward_type,
    rewardName: row.reward_name,
    rewardValue: row.reward_value,
    status: row.status,
    attempts: Number(row.attempts),
    lastError: row.last_error,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    deliveredAt: row.delivered_at ? Number(row.delivered_at) : null,
  };
}

export function listJourneyRewards(guildId, seasonId) {
  return getDb()
    .prepare('SELECT * FROM journey_rewards WHERE guild_id = ? AND season_id = ? ORDER BY level ASC, created_at ASC')
    .all(String(guildId), String(seasonId))
    .map(rewardRow);
}

export function addJourneyReward({
  guildId,
  seasonId,
  level,
  name,
  rewardType = 'cosmetic',
  rewardValue = null,
  description = null,
  actorId = null,
  now = Date.now(),
} = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('Choose a season first.');
  if (season.status === 'archived') throw new ValidationError('Archived seasons cannot be edited.');
  const cleanName = clean(name, 80);
  if (!cleanName || cleanName.length < 2) throw new ValidationError('Give the reward a name.');
  const type = String(rewardType ?? 'cosmetic');
  if (!JOURNEY_REWARD_TYPES.some((entry) => entry.id === type)) throw new ValidationError('Choose a valid reward type.');
  const lvl = clampInt(level, 1, season.totalLevels, 1);
  const value = clean(rewardValue, 200);
  if (type === 'role' && !value) throw new ValidationError('A role reward needs a Discord role id.');
  if (type === 'badge' && !value) throw new ValidationError('A badge reward needs a badge id.');
  const id = uniqueId('jreward');
  getDb()
    .prepare(
      `INSERT INTO journey_rewards (id, guild_id, season_id, level, name, reward_type, reward_value, description, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    )
    .run(id, String(guildId), String(seasonId), lvl, cleanName, type, value, clean(description, 300), Number(now));
  const created = rewardRow(getDb().prepare('SELECT * FROM journey_rewards WHERE id = ?').get(id));
  auditJourney({ guildId, actorId, action: 'reward_created', targetType: 'reward', targetId: id, after: created, now });
  return created;
}

export function updateJourneyReward({ guildId, rewardId, patch = {}, actorId = null, now = Date.now() } = {}) {
  const row = getDb().prepare('SELECT * FROM journey_rewards WHERE guild_id = ? AND id = ?').get(String(guildId), String(rewardId));
  if (!row) throw new ValidationError('That reward does not exist.');
  const current = rewardRow(row);
  const season = getJourneySeason(guildId, current.seasonId);
  if (season?.status === 'archived') throw new ValidationError('Archived seasons cannot be edited.');
  const name = patch.name !== undefined ? clean(patch.name, 80) : current.name;
  if (!name || name.length < 2) throw new ValidationError('Give the reward a name.');
  const type = patch.rewardType !== undefined ? String(patch.rewardType) : current.rewardType;
  if (!JOURNEY_REWARD_TYPES.some((entry) => entry.id === type)) throw new ValidationError('Choose a valid reward type.');
  const value = patch.rewardValue !== undefined ? clean(patch.rewardValue, 200) : current.rewardValue;
  if (type === 'role' && !value) throw new ValidationError('A role reward needs a Discord role id.');
  if (type === 'badge' && !value) throw new ValidationError('A badge reward needs a badge id.');
  const maxLevel = season?.totalLevels ?? current.level;
  const level = patch.level !== undefined ? clampInt(patch.level, 1, maxLevel, current.level) : current.level;
  const description = patch.description !== undefined ? clean(patch.description, 300) : current.description;
  const enabled = patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled;
  try {
    transaction((db) => {
      db.prepare(
        `UPDATE journey_rewards
            SET level = ?, name = ?, reward_type = ?, reward_value = ?, description = ?, enabled = ?
          WHERE guild_id = ? AND id = ?`,
      ).run(level, name, type, value, description, enabled ? 1 : 0, String(guildId), String(rewardId));
      // Pending claims carry a snapshot for delivery. Refresh them so retries use the new reward.
      db.prepare(
        `UPDATE journey_reward_claims
            SET reward_type = ?, reward_name = ?, reward_value = ?, updated_at = ?
          WHERE guild_id = ? AND reward_key = ? AND status IN ('pending', 'failed')`,
      ).run(type, name, value, Number(now), String(guildId), `milestone:${rewardId}`);
    });
  } catch (error) {
    if (String(error?.message ?? '').includes('UNIQUE')) {
      throw new ValidationError('A reward with that name already exists at that level.');
    }
    throw error;
  }
  const updated = rewardRow(getDb().prepare('SELECT * FROM journey_rewards WHERE id = ?').get(rewardId));
  auditJourney({ guildId, actorId, action: 'reward_updated', targetType: 'reward', targetId: rewardId, before: current, after: updated, now });
  return updated;
}

export function deleteJourneyReward({ guildId, rewardId, actorId = null, now = Date.now() } = {}) {
  const row = getDb().prepare('SELECT * FROM journey_rewards WHERE guild_id = ? AND id = ?').get(String(guildId), String(rewardId));
  if (!row) throw new ValidationError('That reward does not exist.');
  getDb().prepare('DELETE FROM journey_rewards WHERE guild_id = ? AND id = ?').run(String(guildId), String(rewardId));
  auditJourney({ guildId, actorId, action: 'reward_deleted', targetType: 'reward', targetId: rewardId, before: rewardRow(row), now });
  return rewardRow(row);
}

function createMilestoneClaims({ guildId, seasonId, userId, level, now }) {
  const rewards = getDb()
    .prepare('SELECT * FROM journey_rewards WHERE guild_id = ? AND season_id = ? AND enabled = 1 AND level <= ? ORDER BY level ASC')
    .all(String(guildId), String(seasonId), Number(level));
  const created = [];
  for (const reward of rewards) {
    const key = `milestone:${reward.id}`;
    const info = getDb()
      .prepare(
        `INSERT OR IGNORE INTO journey_reward_claims
          (id, guild_id, season_id, user_id, reward_key, reward_id, source, reward_type, reward_name, reward_value, status, attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'milestone', ?, ?, ?, 'pending', 0, ?, ?)`,
      )
      .run(
        uniqueId('jclaim'),
        String(guildId),
        String(seasonId),
        String(userId),
        key,
        reward.id,
        reward.reward_type,
        reward.name,
        reward.reward_value,
        Number(now),
        Number(now),
      );
    if (Number(info.changes ?? 0) > 0) {
      created.push(claimRow(getDb().prepare('SELECT * FROM journey_reward_claims WHERE guild_id = ? AND user_id = ? AND reward_key = ?').get(String(guildId), String(userId), key)));
    }
  }
  return created;
}

export function listJourneyRewardClaims(guildId, { seasonId = null, userId = null, status = null, limit = 100 } = {}) {
  const where = ['guild_id = ?'];
  const args = [String(guildId)];
  if (seasonId) {
    where.push('season_id = ?');
    args.push(String(seasonId));
  }
  if (userId) {
    where.push('user_id = ?');
    args.push(String(userId));
  }
  if (status) {
    where.push('status = ?');
    args.push(String(status));
  }
  args.push(clampInt(limit, 1, 200, 100));
  return getDb()
    .prepare(`SELECT * FROM journey_reward_claims WHERE ${where.join(' AND ')} ORDER BY created_at ASC LIMIT ?`)
    .all(...args)
    .map(claimRow);
}

async function deliverClaimRow(row, client, now) {
  let status = 'delivered';
  let error = null;
  try {
    if (row.reward_type === 'role') {
      const roleId = clean(row.reward_value, 64);
      if (!roleId) throw new Error('Role reward is missing a role id.');
      if (!client) throw new Error('Discord client is not available for role delivery.');
      const guild = client.guilds?.cache?.get?.(row.guild_id) ?? (await client.guilds?.fetch?.(row.guild_id).catch(() => null));
      const member = guild?.members?.cache?.get?.(row.user_id) ?? (await guild?.members?.fetch?.(row.user_id).catch(() => null));
      if (!member?.roles?.add) throw new Error('The member is not in the server.');
      if (!member.roles.cache?.has?.(roleId)) await member.roles.add(roleId);
    } else if (row.reward_type === 'badge') {
      const badgeId = clean(row.reward_value, 80);
      if (!badgeId) throw new Error('Badge reward is missing a badge id.');
      awardBadge({ guildId: row.guild_id, userId: row.user_id, badgeId, awardedBy: 'astrobot-journey' });
    }
    // Titles, frames, emblems, stamps, nameplates, cosmetics and items are owned
    // through the delivered claim row itself; no console or role action is needed.
  } catch (caught) {
    status = 'failed';
    error = String(caught?.message ?? caught).slice(0, 300);
  }
  getDb()
    .prepare(
      `UPDATE journey_reward_claims
          SET status = ?, attempts = attempts + 1, last_error = ?, updated_at = ?, delivered_at = ?
        WHERE id = ?`,
    )
    .run(status, error, Number(now), status === 'delivered' ? Number(now) : null, row.id);
  return { id: row.id, userId: row.user_id, rewardName: row.reward_name, status, error };
}

/**
 * Delivers pending milestone and community reward claims. A failed role grant
 * stays on the claim row and can be retried without redoing the mission.
 */
export async function deliverJourneyRewards({
  guildId = null,
  userId = null,
  seasonId = null,
  client = null,
  now = Date.now(),
  force = false,
  limit = 50,
} = {}) {
  const where = ["status IN ('pending', 'failed')"];
  const args = [];
  if (guildId) {
    where.push('guild_id = ?');
    args.push(String(guildId));
  }
  if (userId) {
    where.push('user_id = ?');
    args.push(String(userId));
  }
  if (seasonId) {
    where.push('season_id = ?');
    args.push(String(seasonId));
  }
  args.push(clampInt(limit, 1, 200, 50));
  const rows = getDb()
    .prepare(`SELECT * FROM journey_reward_claims WHERE ${where.join(' AND ')} ORDER BY created_at ASC LIMIT ?`)
    .all(...args);
  const results = [];
  for (const row of rows) {
    const settings = getJourneySettings(row.guild_id);
    if (!force) {
      if (row.status === 'failed' && Number(row.attempts) >= settings.retryAttempts) continue;
      if (Number(row.attempts) > 0 && Number(now) - Number(row.updated_at) < settings.retryMinutes * 60_000) continue;
    }
    results.push(await deliverClaimRow(row, client, now));
  }
  return {
    attempted: results.length,
    delivered: results.filter((entry) => entry.status === 'delivered').length,
    failed: results.filter((entry) => entry.status === 'failed').length,
    results,
  };
}

/* ── Community milestones ──────────────────────────────────────────────── */

function communityRow(row) {
  if (!row) return null;
  const db = getDb();
  const current = Number(
    db.prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM journey_community_contributions WHERE milestone_id = ?').get(row.id)?.total ?? 0,
  );
  const contributors = Number(
    db.prepare('SELECT COUNT(DISTINCT user_id) AS count FROM journey_community_contributions WHERE milestone_id = ?').get(row.id)?.count ?? 0,
  );
  return {
    id: row.id,
    guildId: row.guild_id,
    seasonId: row.season_id,
    title: row.title,
    description: row.description,
    eventType: row.event_type,
    target: Number(row.target),
    current,
    percent: Math.min(100, Math.round((current / Math.max(1, Number(row.target))) * 100)),
    reached: current >= Number(row.target),
    contributors,
    rewardType: row.reward_type,
    rewardName: row.reward_name,
    rewardValue: row.reward_value,
    serverScope: parseJson(row.server_scope, []),
    availableFrom: row.available_from ? Number(row.available_from) : null,
    expiresAt: row.expires_at ? Number(row.expires_at) : null,
    enabled: Boolean(row.enabled),
    createdBy: row.created_by,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export function listJourneyCommunity(guildId, { seasonId = null, includeDisabled = true } = {}) {
  const rows = seasonId
    ? getDb()
        .prepare('SELECT * FROM journey_community_milestones WHERE guild_id = ? AND season_id = ? ORDER BY created_at ASC')
        .all(String(guildId), String(seasonId))
    : getDb().prepare('SELECT * FROM journey_community_milestones WHERE guild_id = ? ORDER BY created_at ASC').all(String(guildId));
  return rows.map(communityRow).filter((row) => includeDisabled || row.enabled);
}

export function getJourneyCommunityMilestone(guildId, milestoneId) {
  return communityRow(
    getDb()
      .prepare('SELECT * FROM journey_community_milestones WHERE guild_id = ? AND id = ?')
      .get(String(guildId), String(milestoneId)),
  );
}

export function createJourneyCommunity({
  guildId,
  seasonId,
  title,
  description = null,
  eventType,
  target,
  rewardType = 'cosmetic',
  rewardName,
  rewardValue = null,
  serverScope = [],
  availableFrom = null,
  expiresAt = null,
  actorId = null,
  now = Date.now(),
} = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('Choose a season first.');
  if (season.status === 'archived') throw new ValidationError('Archived seasons cannot be edited.');
  const cleanTitle = clean(title, 80);
  if (!cleanTitle || cleanTitle.length < 2) throw new ValidationError('Give the community milestone a title.');
  if (!JOURNEY_EVENT_TYPES[eventType]) {
    throw new ValidationError('Choose a verified community objective. Unverified objectives such as hot-zone hold minutes are not supported.');
  }
  const cleanRewardName = clean(rewardName, 80) ?? 'Community reward';
  const type = JOURNEY_REWARD_TYPES.some((entry) => entry.id === rewardType) ? rewardType : 'cosmetic';
  const scope = [...new Set((Array.isArray(serverScope) ? serverScope : []).map((value) => clean(value, 64)).filter(Boolean))].slice(0, MAX_SCOPE_SERVERS);
  const from = availableFrom == null || availableFrom === '' ? null : Number(availableFrom);
  const expires = expiresAt == null || expiresAt === '' ? null : Number(expiresAt);
  if (from != null && !Number.isFinite(from)) throw new ValidationError('The start date is not valid.');
  if (expires != null && !Number.isFinite(expires)) throw new ValidationError('The expiry date is not valid.');
  if (from && expires && expires <= from) throw new ValidationError('The expiry date must be after the start date.');
  const id = uniqueId('jcommunity');
  getDb()
    .prepare(
      `INSERT INTO journey_community_milestones
        (id, guild_id, season_id, title, description, event_type, target, reward_type, reward_name, reward_value,
         server_scope, available_from, expires_at, enabled, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    )
    .run(
      id,
      String(guildId),
      String(seasonId),
      cleanTitle,
      clean(description, 400),
      eventType,
      clampInt(target ?? 1, 1, MAX_TARGET, 1),
      type,
      cleanRewardName,
      clean(rewardValue, 200),
      JSON.stringify(scope),
      from,
      expires,
      actorId ? String(actorId) : null,
      Number(now),
      Number(now),
    );
  const created = getJourneyCommunityMilestone(guildId, id);
  auditJourney({ guildId, actorId, action: 'community_created', targetType: 'community', targetId: id, after: created, now });
  return created;
}

export function updateJourneyCommunity({ guildId, milestoneId, patch = {}, actorId = null, now = Date.now() } = {}) {
  const current = getJourneyCommunityMilestone(guildId, milestoneId);
  if (!current) throw new ValidationError('That community milestone does not exist.');
  const eventType = patch.eventType ?? current.eventType;
  if (!JOURNEY_EVENT_TYPES[eventType]) throw new ValidationError('Choose a verified community objective.');
  const serverScope = patch.serverScope !== undefined ? patch.serverScope : current.serverScope;
  const scope = [...new Set((Array.isArray(serverScope) ? serverScope : []).map((value) => clean(value, 64)).filter(Boolean))].slice(0, MAX_SCOPE_SERVERS);
  const target = clampInt(patch.target ?? current.target, 1, MAX_TARGET, current.target);
  const expiresAt = patch.expiresAt !== undefined ? (patch.expiresAt == null || patch.expiresAt === '' ? null : Number(patch.expiresAt)) : current.expiresAt;
  const availableFrom = patch.availableFrom !== undefined ? (patch.availableFrom == null || patch.availableFrom === '' ? null : Number(patch.availableFrom)) : current.availableFrom;
  if (expiresAt != null && !Number.isFinite(expiresAt)) throw new ValidationError('The expiry date is not valid.');
  if (availableFrom != null && !Number.isFinite(availableFrom)) throw new ValidationError('The start date is not valid.');
  getDb()
    .prepare(
      `UPDATE journey_community_milestones
          SET title = ?, description = ?, event_type = ?, target = ?, reward_type = ?, reward_name = ?, reward_value = ?,
              server_scope = ?, available_from = ?, expires_at = ?, enabled = ?, updated_at = ?
        WHERE guild_id = ? AND id = ?`,
    )
    .run(
      clean(patch.title, 80) ?? current.title,
      patch.description !== undefined ? clean(patch.description, 400) : current.description,
      eventType,
      target,
      JOURNEY_REWARD_TYPES.some((entry) => entry.id === (patch.rewardType ?? current.rewardType))
        ? patch.rewardType ?? current.rewardType
        : current.rewardType,
      clean(patch.rewardName, 80) ?? current.rewardName,
      patch.rewardValue !== undefined ? clean(patch.rewardValue, 200) : current.rewardValue,
      JSON.stringify(scope),
      availableFrom,
      expiresAt,
      patch.enabled === undefined ? (current.enabled ? 1 : 0) : patch.enabled ? 1 : 0,
      Number(now),
      String(guildId),
      String(milestoneId),
    );
  const updated = getJourneyCommunityMilestone(guildId, milestoneId);
  auditJourney({ guildId, actorId, action: 'community_updated', targetType: 'community', targetId: milestoneId, before: current, after: updated, now });
  return updated;
}

export function deleteJourneyCommunity({ guildId, milestoneId, actorId = null, now = Date.now() } = {}) {
  const current = getJourneyCommunityMilestone(guildId, milestoneId);
  if (!current) throw new ValidationError('That community milestone does not exist.');
  if (current.contributors > 0) {
    throw new ValidationError('That milestone already has contributions. Disable it instead to keep the history.');
  }
  getDb().prepare('DELETE FROM journey_community_milestones WHERE guild_id = ? AND id = ?').run(String(guildId), String(milestoneId));
  auditJourney({ guildId, actorId, action: 'community_deleted', targetType: 'community', targetId: milestoneId, before: current, now });
  return current;
}

/* ── Verified event engine ─────────────────────────────────────────────── */

function identityFor(input, guildId, source) {
  let playerId = clean(input.playerId ?? input.userId, 40);
  let gamertag = clean(input.gamertag, 100);
  let platform = clean(input.platform, 20);
  let link = null;
  if (playerId) link = getLink(guildId, playerId);
  if (!playerId && gamertag) {
    const found = getLinkByGamertag(guildId, gamertag);
    if (!found) return { ok: false, reason: 'gamertag is not linked to a Discord account' };
    playerId = String(found.user_id);
    link = found;
  }
  if (!playerId) return { ok: false, reason: 'missing player identity' };
  if (gamertag) {
    const owner = getLinkByGamertag(guildId, gamertag);
    if (owner && String(owner.user_id) !== String(playerId)) return { ok: false, reason: 'gamertag belongs to another player' };
    if (!owner && source !== 'custom_event' && source !== 'admin_correction') {
      return { ok: false, reason: 'player identity is not linked' };
    }
  }
  if (source === 'rcon' && !gamertag && !link?.gamertag) return { ok: false, reason: 'missing linked gamertag' };
  return {
    ok: true,
    playerId: String(playerId),
    gamertag: gamertag ?? link?.gamertag ?? null,
    platform: platform ?? link?.platform ?? null,
  };
}

/**
 * Checks and normalizes one incoming event. Pure checks plus read-only link
 * lookups; never awards progress.
 */
export function normalizeJourneyEvent(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== 'object') return { ok: false, reason: 'event is not an object' };
  const guildId = clean(input.guildId, 32);
  if (!guildId) return { ok: false, reason: 'missing guild id' };
  const eventType = String(input.eventType ?? '');
  if (!JOURNEY_EVENT_TYPES[eventType]) return { ok: false, reason: `unsupported event type ${eventType || '(empty)'}` };
  if (input.verificationStatus && String(input.verificationStatus) !== 'verified') {
    return { ok: false, reason: 'event is not verified' };
  }
  if (input.verified === false) return { ok: false, reason: 'event is not verified' };
  const source = String(input.source ?? '');
  if (!VERIFIED_SOURCES.has(source)) return { ok: false, reason: `unknown event source ${source || '(empty)'}` };
  if (source === 'gportal' || source === 'nitrado') {
    const provider = providerInfo(source);
    if (provider?.status !== 'verified') {
      return { ok: false, reason: `${source} adapter is not verified in this install; mission progress was not awarded` };
    }
  }
  const completedAt = Number(input.eventCompletedAt ?? input.timestamp ?? now);
  const startAt = Number(input.eventStartAt ?? completedAt);
  if (!Number.isFinite(completedAt) || completedAt <= 0) return { ok: false, reason: 'invalid completion time' };
  if (!Number.isFinite(startAt) || startAt <= 0 || startAt > completedAt + 1000) return { ok: false, reason: 'invalid start time' };
  if (completedAt > now + MAX_FUTURE_MS) return { ok: false, reason: 'event time is in the future' };
  const identity = identityFor(input, guildId, source);
  if (!identity.ok) return { ok: false, reason: identity.reason };

  let placement = null;
  if (input.placement !== undefined && input.placement !== null && input.placement !== '') {
    placement = Math.trunc(Number(input.placement));
    if (!Number.isFinite(placement) || placement < 1) return { ok: false, reason: 'invalid placement' };
  }
  const serverId = clean(input.serverId, 64);
  const sourceRef = clean(input.sourceRef, 160);
  const eventId =
    clean(input.eventId, 160) ??
    `${guildId}:${eventType}:${identity.playerId}:${createHash('sha1')
      .update([eventType, startAt, completedAt, identity.gamertag ?? '', serverId ?? '', sourceRef ?? ''].join('|'))
      .digest('hex')
      .slice(0, 16)}`;
  return {
    ok: true,
    event: {
      eventId,
      guildId,
      serverId,
      eventType,
      playerId: identity.playerId,
      gamertag: identity.gamertag,
      platform: identity.platform,
      eventStartAt: Math.trunc(startAt),
      eventCompletedAt: Math.trunc(completedAt),
      participationStatus: clean(input.participationStatus, 32) ?? 'participated',
      outcome: clean(input.outcome, 120),
      placement,
      verificationStatus: 'verified',
      source,
      sourceRef,
      metadata: input.metadata && typeof input.metadata === 'object' ? input.metadata : {},
    },
  };
}

function missionMatchesEvent(mission, event, settings) {
  if (mission.missionType === 'mission_sequence') return false;
  if (!mission.enabled) return false;
  if (!missionWindowOpen(mission, event.eventCompletedAt)) return false;
  if (mission.eventType !== event.eventType) return false;
  if (mission.minPlacement && (!event.placement || event.placement > mission.minPlacement)) return false;
  if (mission.serverScope?.length > 0) {
    if (!event.serverId || !mission.serverScope.includes(String(event.serverId))) return false;
  }
  return true;
}

function completeMissionForUsers({ guildId, season, mission, userIds, periodKey, eventId, now, results }) {
  const db = getDb();
  const uniqueUsers = [...new Set(userIds.map((value) => String(value)).filter(Boolean))];
  for (const userId of uniqueUsers) {
    let passport = ensureJourneyPassport({ guildId, season, userId, now });
    const stampId = uniqueId('jstamp');
    const stampKey = `${mission.rarity}:${mission.category}:${mission.id}`;
    db.prepare(
      `INSERT OR IGNORE INTO journey_stamps
        (id, guild_id, season_id, user_id, mission_id, event_id, period_key, name, category, rarity, stamp_key, awarded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      stampId,
      String(guildId),
      String(season.id),
      userId,
      mission.id,
      eventId ?? null,
      periodKey,
      mission.title,
      mission.category,
      mission.rarity,
      stampKey,
      Number(now),
    );
    const completion = db
      .prepare(
        `INSERT OR IGNORE INTO journey_mission_completions
          (guild_id, season_id, mission_id, user_id, period_key, points_awarded, stamp_id, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(String(guildId), String(season.id), mission.id, userId, periodKey, mission.points, stampId, Number(now));
    if (Number(completion.changes ?? 0) === 0) continue;

    const points = Number(passport.points) + Number(mission.points);
    const progress = levelProgress(season.id, points);
    const beforeLevel = Number(passport.level);
    db.prepare(
      `UPDATE journey_passports
          SET points = ?, level = ?, completed_missions = completed_missions + 1, updated_at = ?
        WHERE guild_id = ? AND season_id = ? AND user_id = ?`,
    ).run(points, progress.level, Number(now), String(guildId), String(season.id), userId);
    passport = getJourneyPassport(guildId, season.id, userId);
    const claims = createMilestoneClaims({
      guildId,
      seasonId: season.id,
      userId,
      level: Math.max(beforeLevel, progress.level),
      now,
    });
    results.stamps.push({
      userId,
      missionId: mission.id,
      name: mission.title,
      category: mission.category,
      rarity: mission.rarity,
      stampId,
      points: mission.points,
    });
    results.claims.push(...claims);
    results.passports.push({ userId, points, level: progress.level, levelUp: progress.level > beforeLevel });
  }
}

function completeSequenceMissions({ guildId, season, userId, now, results, depth = 0 }) {
  if (depth > 3) return;
  const db = getDb();
  const sequences = listJourneyMissions(guildId, { seasonId: season.id }).filter(
    (mission) => mission.missionType === 'mission_sequence' && mission.enabled,
  );
  for (const mission of sequences) {
    if (!missionWindowOpen(mission, now) || mission.sequence.length === 0) continue;
    const placeholders = mission.sequence.map(() => '?').join(', ');
    const done = Number(
      db
        .prepare(
          `SELECT COUNT(DISTINCT mission_id) AS count FROM journey_mission_completions
            WHERE guild_id = ? AND season_id = ? AND user_id = ? AND mission_id IN (${placeholders})`,
        )
        .get(String(guildId), String(season.id), String(userId), ...mission.sequence)?.count ?? 0,
    );
    if (done < mission.sequence.length) continue;
    const existing = db
      .prepare(
        `SELECT completed_at FROM journey_mission_progress
          WHERE guild_id = ? AND season_id = ? AND mission_id = ? AND user_id = ? AND period_key = 'season'`,
      )
      .get(String(guildId), String(season.id), mission.id, String(userId));
    if (existing?.completed_at) continue;
    db.prepare(
      `INSERT INTO journey_mission_progress
        (guild_id, season_id, mission_id, user_id, period_key, progress, completed_at, updated_at)
       VALUES (?, ?, ?, ?, 'season', ?, ?, ?)
       ON CONFLICT(guild_id, season_id, mission_id, user_id, period_key) DO UPDATE SET
         progress = excluded.progress, completed_at = excluded.completed_at, updated_at = excluded.updated_at`,
    ).run(String(guildId), String(season.id), mission.id, String(userId), mission.target, Number(now), Number(now));
    completeMissionForUsers({
      guildId,
      season,
      mission,
      userIds: [userId],
      periodKey: 'season',
      eventId: null,
      now,
      results,
    });
    completeSequenceMissions({ guildId, season, userId, now, results, depth: depth + 1 });
  }
}

function applyCommunityContributions({ event, season, now, results }) {
  const db = getDb();
  const milestones = listJourneyCommunity(event.guildId, { seasonId: season.id, includeDisabled: false });
  for (const milestone of milestones) {
    if (!milestone.enabled) continue;
    if (milestone.eventType !== event.eventType) continue;
    if (milestone.availableFrom && event.eventCompletedAt < milestone.availableFrom) continue;
    if (milestone.expiresAt && event.eventCompletedAt > milestone.expiresAt) continue;
    if (milestone.serverScope.length > 0 && (!event.serverId || !milestone.serverScope.includes(String(event.serverId)))) continue;
    const inserted = db
      .prepare(
        `INSERT OR IGNORE INTO journey_community_contributions (milestone_id, guild_id, user_id, event_id, amount, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
      )
      .run(milestone.id, String(event.guildId), event.playerId, event.eventId, Number(now));
    if (Number(inserted.changes ?? 0) === 0) continue;
    const updated = getJourneyCommunityMilestone(event.guildId, milestone.id);
    results.community.push({ milestoneId: milestone.id, title: milestone.title, current: updated.current, target: updated.target, reached: updated.reached });
    if (!updated.reached) continue;
    const contributors = db
      .prepare('SELECT DISTINCT user_id FROM journey_community_contributions WHERE milestone_id = ?')
      .all(milestone.id)
      .map((row) => String(row.user_id));
    for (const userId of contributors) {
      const key = `community:${milestone.id}`;
      const claim = db
        .prepare(
          `INSERT OR IGNORE INTO journey_reward_claims
            (id, guild_id, season_id, user_id, reward_key, reward_id, source, reward_type, reward_name, reward_value, status, attempts, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'community', ?, ?, ?, 'pending', 0, ?, ?)`,
        )
        .run(
          uniqueId('jclaim'),
          String(event.guildId),
          String(season.id),
          userId,
          key,
          milestone.id,
          milestone.rewardType,
          milestone.rewardName,
          milestone.rewardValue,
          Number(now),
          Number(now),
        );
      if (Number(claim.changes ?? 0) > 0) {
        results.claims.push(
          claimRow(db.prepare('SELECT * FROM journey_reward_claims WHERE guild_id = ? AND user_id = ? AND reward_key = ?').get(String(event.guildId), userId, key)),
        );
      }
    }
  }
}

function updateStreaksForEvent({ event, season, now }) {
  const db = getDb();
  const settings = getJourneySettings(event.guildId);
  for (const kind of ['daily', 'weekly']) {
    const schedule = kind === 'daily' ? 'daily' : 'weekly';
    const period = journeyPeriodKey(schedule, event.eventCompletedAt, settings);
    const previousPeriod = journeyPeriodKey(schedule, event.eventCompletedAt - (kind === 'daily' ? DAY_MS : WEEK_MS), settings);
    const row = db
      .prepare('SELECT * FROM journey_streaks WHERE guild_id = ? AND season_id = ? AND user_id = ? AND kind = ?')
      .get(String(event.guildId), String(season.id), event.playerId, kind);
    if (!row) {
      db.prepare(
        `INSERT INTO journey_streaks (guild_id, season_id, user_id, kind, current_streak, best_streak, last_period, updated_at)
         VALUES (?, ?, ?, ?, 1, 1, ?, ?)`,
      ).run(String(event.guildId), String(season.id), event.playerId, kind, period, Number(now));
      continue;
    }
    if (row.last_period === period) continue;
    const current = row.last_period === previousPeriod ? Number(row.current_streak) + 1 : 1;
    const best = Math.max(Number(row.best_streak), current);
    db.prepare(
      `UPDATE journey_streaks SET current_streak = ?, best_streak = ?, last_period = ?, updated_at = ?
        WHERE guild_id = ? AND season_id = ? AND user_id = ? AND kind = ?`,
    ).run(current, best, period, Number(now), String(event.guildId), String(season.id), event.playerId, kind);
  }
}

export function getJourneyStreak(guildId, seasonId, userId, kind = 'daily') {
  const row = getDb()
    .prepare('SELECT * FROM journey_streaks WHERE guild_id = ? AND season_id = ? AND user_id = ? AND kind = ?')
    .get(String(guildId), String(seasonId), String(userId), String(kind));
  return row
    ? { kind: row.kind, current: Number(row.current_streak), best: Number(row.best_streak), lastPeriod: row.last_period }
    : { kind, current: 0, best: 0, lastPeriod: null };
}

function applyVerifiedEventInTransaction(ev, season, now) {
  const db = getDb();
  const settings = getJourneySettings(ev.guildId);
  const results = {
    applied: true,
    stamps: [],
    claims: [],
    completedMissions: [],
    passports: [],
    community: [],
    levelUp: false,
  };
  ensureJourneyPassport({ guildId: ev.guildId, season, userId: ev.playerId, now });
  let team = null;
  const missions = listJourneyMissions(ev.guildId, { seasonId: season.id, includeDisabled: false });
  for (const mission of missions) {
    if (!missionMatchesEvent(mission, ev, settings)) continue;
    let progressUserId = ev.playerId;
    let awardUsers = [ev.playerId];
    if (mission.teamMode) {
      if (!team) team = getTeamForUser(ev.guildId, ev.playerId) ?? null;
      if (!team) continue;
      progressUserId = `team:${team.id}`;
      const members = listMembers(team.id).map((member) => String(member.user_id));
      if (members.length === 0) continue;
      awardUsers = members;
    }
    const periodKey = missionPeriod(mission, ev.eventCompletedAt, settings);
    const logged = db
      .prepare('INSERT OR IGNORE INTO journey_event_mission_log (event_id, mission_id, created_at) VALUES (?, ?, ?)')
      .run(ev.eventId, mission.id, Number(now));
    if (Number(logged.changes ?? 0) === 0) continue;
    const row = db
      .prepare(
        `SELECT * FROM journey_mission_progress
          WHERE guild_id = ? AND season_id = ? AND mission_id = ? AND user_id = ? AND period_key = ?`,
      )
      .get(String(ev.guildId), String(season.id), mission.id, progressUserId, periodKey);
    if (row?.completed_at) continue;
    const previous = Number(row?.progress ?? 0);
    const progress = Math.min(mission.target, previous + 1);
    const completed = progress >= mission.target;
    db.prepare(
      `INSERT INTO journey_mission_progress
        (guild_id, season_id, mission_id, user_id, period_key, progress, completed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, season_id, mission_id, user_id, period_key) DO UPDATE SET
         progress = excluded.progress,
         completed_at = COALESCE(journey_mission_progress.completed_at, excluded.completed_at),
         updated_at = excluded.updated_at`,
    ).run(
      String(ev.guildId),
      String(season.id),
      mission.id,
      progressUserId,
      periodKey,
      progress,
      completed ? Number(now) : null,
      Number(now),
    );
    if (!completed) continue;
    results.completedMissions.push({ missionId: mission.id, title: mission.title, userIds: awardUsers });
    completeMissionForUsers({
      guildId: ev.guildId,
      season,
      mission,
      userIds: awardUsers,
      periodKey,
      eventId: ev.eventId,
      now,
      results,
    });
    for (const userId of awardUsers) {
      completeSequenceMissions({ guildId: ev.guildId, season, userId, now, results });
    }
  }
  applyCommunityContributions({ event: ev, season, now, results });
  updateStreaksForEvent({ event: ev, season, now });
  results.levelUp = results.passports.some((entry) => entry.levelUp);
  refreshJourneyLeaderboardInTransaction(ev.guildId, season.id, now, db);
  return results;
}

/**
 * Stores one verified event and updates mission progress. Duplicate ids and
 * unverified inputs are refused. Returns a plain result object for hooks.
 */
export function recordJourneyEvent(input, { now = Date.now() } = {}) {
  const normalized = normalizeJourneyEvent(input, { now });
  if (!normalized.ok) {
    return { recorded: false, duplicate: false, rejected: true, reason: normalized.reason, eventId: null, applied: false };
  }
  const event = normalized.event;
  const db = getDb();
  const existing = db.prepare('SELECT event_id FROM journey_events WHERE event_id = ?').get(event.eventId);
  if (existing) {
    return { recorded: false, duplicate: true, rejected: false, reason: 'duplicate event', eventId: event.eventId, applied: false };
  }
  const settings = getJourneySettings(event.guildId);
  if (!settings.enabled) {
    return { recorded: false, duplicate: false, rejected: true, reason: 'Astro Journey is disabled on this server.', eventId: event.eventId, applied: false };
  }
  const seasonAtEvent = seasonRow(
    db
      .prepare(
        `SELECT * FROM journey_seasons
          WHERE guild_id = ? AND start_at <= ? AND end_at >= ? AND status <> 'draft'
          ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'ended' THEN 2 ELSE 3 END, season_number DESC
          LIMIT 1`,
      )
      .get(event.guildId, event.eventCompletedAt, event.eventCompletedAt),
  );
  const activeSeason = seasonAtEvent?.status === 'active' ? seasonAtEvent : null;
  const result = transaction(() => {
    db.prepare(
      `INSERT INTO journey_events
        (event_id, guild_id, season_id, server_id, event_type, player_id, gamertag, platform, event_start_at,
         event_completed_at, participation_status, outcome, placement, verification_status, source, source_ref,
         metadata_json, timestamp, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'verified', ?, ?, ?, ?, ?)`,
    ).run(
      event.eventId,
      event.guildId,
      seasonAtEvent?.id ?? null,
      event.serverId,
      event.eventType,
      event.playerId,
      event.gamertag,
      event.platform,
      event.eventStartAt,
      event.eventCompletedAt,
      event.participationStatus,
      event.outcome,
      event.placement,
      event.source,
      event.sourceRef,
      JSON.stringify(event.metadata ?? {}),
      Number(now),
      Number(now),
    );
    if (!activeSeason) return { applied: false };
    return applyVerifiedEventInTransaction(event, activeSeason, now);
  });
  return {
    recorded: true,
    duplicate: false,
    rejected: false,
    reason: activeSeason ? null : 'no active season',
    eventId: event.eventId,
    seasonId: activeSeason?.id ?? null,
    applied: Boolean(result.applied),
    ...result,
  };
}

/**
 * Prepared provider entry point. GPORTAL and Nitrado adapters exist in game
 * intelligence but are marked unverified, so no progress is awarded until a
 * provider is confirmed.
 */
export function ingestJourneyProviderLine(providerId, line, context = {}) {
  const provider = providerInfo(providerId);
  if (!provider) return { recorded: false, reason: 'unknown event source' };
  if (provider.status !== 'verified') {
    return {
      recorded: false,
      rejected: true,
      reason: `${provider.label} is not verified in this install; no mission progress was awarded.`,
      providerStatus: provider.status,
    };
  }
  if (!context.event) {
    return { recorded: false, rejected: true, reason: 'no normalized event was supplied for this provider line.' };
  }
  return recordJourneyEvent({ ...context.event, source: providerId, verified: true }, { now: context.now });
}

/* ── Catch-up, dynamic missions and leaderboard ────────────────────────── */

export function applyCatchUpProgress({ guildId, userId, seasonId, now = Date.now() } = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season || season.status !== 'active') return { applied: 0 };
  const settings = getJourneySettings(guildId);
  const missions = listJourneyMissions(guildId, { seasonId, includeDisabled: false }).filter(
    (mission) => mission.catchUp && mission.missionType !== 'mission_sequence',
  );
  let applied = 0;
  for (const mission of missions) {
    const events = getDb()
      .prepare(
        `SELECT * FROM journey_events
          WHERE guild_id = ? AND player_id = ? AND event_type = ?
            AND event_completed_at >= ? AND event_completed_at <= ?
          ORDER BY event_completed_at ASC LIMIT 500`,
      )
      .all(String(guildId), String(userId), mission.eventType, season.startAt, Math.min(now, season.endAt));
    const matching = events.filter((row) => {
      if (mission.minPlacement && (!row.placement || Number(row.placement) > mission.minPlacement)) return false;
      if (mission.serverScope?.length > 0 && (!row.server_id || !mission.serverScope.includes(String(row.server_id)))) return false;
      return missionWindowOpen(mission, Number(row.event_completed_at));
    });
    if (matching.length === 0) continue;
    const periodKey = missionPeriod(mission, now, settings);
    const results = { stamps: [], claims: [], completedMissions: [], passports: [], community: [] };
    transaction(() => {
      const db = getDb();
      const row = db
        .prepare(
          `SELECT * FROM journey_mission_progress
            WHERE guild_id = ? AND season_id = ? AND mission_id = ? AND user_id = ? AND period_key = ?`,
        )
        .get(String(guildId), String(seasonId), mission.id, String(userId), periodKey);
      if (row?.completed_at) return;
      let progress = Number(row?.progress ?? 0);
      let counted = 0;
      for (const eventRow of matching) {
        if (progress >= mission.target) break;
        const logged = db
          .prepare('INSERT OR IGNORE INTO journey_event_mission_log (event_id, mission_id, created_at) VALUES (?, ?, ?)')
          .run(eventRow.event_id, mission.id, Number(now));
        if (Number(logged.changes ?? 0) === 0) continue;
        progress += 1;
        counted += 1;
      }
      if (counted === 0) return;
      const completed = progress >= mission.target;
      db.prepare(
        `INSERT INTO journey_mission_progress
          (guild_id, season_id, mission_id, user_id, period_key, progress, completed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(guild_id, season_id, mission_id, user_id, period_key) DO UPDATE SET
           progress = excluded.progress,
           completed_at = COALESCE(journey_mission_progress.completed_at, excluded.completed_at),
           updated_at = excluded.updated_at`,
      ).run(
        String(guildId),
        String(seasonId),
        mission.id,
        String(userId),
        periodKey,
        progress,
        completed ? Number(now) : null,
        Number(now),
      );
      applied += counted;
      if (completed) {
        completeMissionForUsers({
          guildId,
          season,
          mission,
          userIds: [userId],
          periodKey,
          eventId: matching[matching.length - 1].event_id,
          now,
          results,
        });
        completeSequenceMissions({ guildId, season, userId, now, results });
      }
    });
  }
  return { applied };
}

export function generateDynamicMissions({
  guildId,
  seasonId,
  eventTypes = ['event_join', 'event_win', 'rally_join', 'treasure_claim'],
  actorId = null,
  now = Date.now(),
} = {}) {
  const season = getJourneySeason(guildId, seasonId);
  if (!season) throw new ValidationError('Choose a season first.');
  const created = [];
  const existing = new Set(listJourneyMissions(guildId, { seasonId }).map((mission) => mission.title.toLowerCase()));
  for (const eventType of eventTypes) {
    if (!JOURNEY_EVENT_TYPES[eventType]) continue;
    const label = JOURNEY_EVENT_TYPES[eventType].label;
    const title = `Dynamic: ${label}`;
    if (existing.has(title.toLowerCase())) continue;
    const mission = createJourneyMission({
      guildId,
      seasonId,
      actorId,
      now,
      title,
      category: eventType.startsWith('rally') ? 'rally' : eventType === 'treasure_claim' ? 'treasure' : 'special_event',
      missionType: 'limited_time',
      eventType,
      target: 1,
      points: 50,
      rarity: 'bronze',
      schedule: 'limited',
      expiresAt: Math.min(season.endAt, Number(now) + 7 * DAY_MS),
      description: `Generated opportunity: ${label}.`,
    });
    created.push(mission);
    existing.add(title.toLowerCase());
  }
  return created;
}

function refreshJourneyLeaderboardInTransaction(guildId, seasonId, now, db = getDb()) {
  const rows = db
    .prepare(
      `SELECT user_id, points, level FROM journey_passports
        WHERE guild_id = ? AND season_id = ?
        ORDER BY points DESC, level DESC, issued_at ASC LIMIT 500`,
    )
    .all(String(guildId), String(seasonId));
  db.prepare('DELETE FROM journey_leaderboard WHERE guild_id = ? AND season_id = ?').run(String(guildId), String(seasonId));
  const insert = db.prepare(
    'INSERT INTO journey_leaderboard (guild_id, season_id, user_id, points, rank, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  rows.forEach((row, index) => {
    insert.run(String(guildId), String(seasonId), row.user_id, Number(row.points), index + 1, Number(now));
  });
  return rows.length;
}

export function refreshJourneyLeaderboard(guildId, seasonId, now = Date.now()) {
  return transaction(() => refreshJourneyLeaderboardInTransaction(guildId, seasonId, now));
}

export function journeyLeaderboard(guildId, { seasonId = null, limit = 25, now = Date.now() } = {}) {
  const season = resolveJourneySeason(guildId, seasonId, now);
  if (!season) return { season: null, entries: [] };
  refreshJourneyLeaderboard(guildId, season.id, now);
  const entries = getDb()
    .prepare(
      `SELECT lb.*, p.level, p.completed_missions
         FROM journey_leaderboard lb
         JOIN journey_passports p
           ON p.guild_id = lb.guild_id AND p.season_id = lb.season_id AND p.user_id = lb.user_id
        WHERE lb.guild_id = ? AND lb.season_id = ?
        ORDER BY lb.rank ASC LIMIT ?`,
    )
    .all(String(guildId), String(season.id), clampInt(limit, 1, 100, 25))
    .map((row) => ({
      rank: Number(row.rank),
      userId: row.user_id,
      points: Number(row.points),
      level: Number(row.level),
      completedMissions: Number(row.completed_missions),
    }));
  return { season, entries };
}

/* ── Admin correction ──────────────────────────────────────────────────── */

export function adminAdjustMissionProgress({
  guildId,
  actorId,
  userId,
  missionId,
  value,
  reason,
  seasonId = null,
  now = Date.now(),
} = {}) {
  if (!actorId) throw new ValidationError('An administrator id is required for a manual correction.');
  const cleanReason = clean(reason, 300);
  if (!cleanReason || cleanReason.length < 3) throw new ValidationError('Write a reason for the manual correction. It is stored in the audit log.');
  if (!userId) throw new ValidationError('Choose a player.');
  const mission = getJourneyMission(guildId, missionId);
  if (!mission) throw new ValidationError('That mission does not exist.');
  const season = seasonId ? getJourneySeason(guildId, seasonId) : getJourneySeason(guildId, mission.seasonId);
  if (!season) throw new ValidationError('That season does not exist.');
  if (season.status === 'archived') throw new ValidationError('Archived seasons cannot be changed.');
  if (mission.teamMode) throw new ValidationError('Team mission progress follows team events and cannot be set by hand.');
  const target = Number(mission.target);
  const nextValue = clampInt(value, 0, target, 0);
  const settings = getJourneySettings(guildId);
  const periodKey = mission.missionType === 'mission_sequence' ? 'season' : missionPeriod(mission, now, settings);
  const previousRow = getDb()
    .prepare(
      `SELECT * FROM journey_mission_progress
        WHERE guild_id = ? AND season_id = ? AND mission_id = ? AND user_id = ? AND period_key = ?`,
    )
    .get(String(guildId), String(season.id), mission.id, String(userId), periodKey);
  const previous = Number(previousRow?.progress ?? 0);
  const wasCompleted = Boolean(previousRow?.completed_at);
  const results = { stamps: [], claims: [], completedMissions: [], passports: [], community: [] };
  transaction(() => {
    const db = getDb();
    const completedNow = nextValue >= target;
    db.prepare(
      `INSERT INTO journey_mission_progress
        (guild_id, season_id, mission_id, user_id, period_key, progress, completed_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, season_id, mission_id, user_id, period_key) DO UPDATE SET
         progress = excluded.progress,
         completed_at = COALESCE(journey_mission_progress.completed_at, excluded.completed_at),
         updated_at = excluded.updated_at`,
    ).run(
      String(guildId),
      String(season.id),
      mission.id,
      String(userId),
      periodKey,
      nextValue,
      completedNow ? Number(now) : null,
      Number(now),
    );
    if (completedNow && !wasCompleted && season.status === 'active') {
      ensureJourneyPassport({ guildId, season, userId, now });
      completeMissionForUsers({
        guildId,
        season,
        mission,
        userIds: [userId],
        periodKey,
        eventId: null,
        now,
        results,
      });
      completeSequenceMissions({ guildId, season, userId, now, results });
    }
    auditJourney({
      guildId,
      actorId,
      action: 'mission_progress_corrected',
      targetType: 'mission_progress',
      targetId: `${mission.id}:${userId}`,
      before: { progress: previous, completedAt: previousRow?.completed_at ?? null },
      after: { progress: nextValue, completedAt: completedNow ? Number(now) : previousRow?.completed_at ?? null },
      reason: cleanReason,
      now,
    });
  });
  return {
    missionId: mission.id,
    userId: String(userId),
    previous,
    value: nextValue,
    target,
    claims: results.claims,
    stamps: results.stamps,
    audits: 1,
  };
}

/* ── Player views ──────────────────────────────────────────────────────── */

export function missionViewForPlayer({ guildId, mission, userId, season, now = Date.now(), settings = null }) {
  const activeSettings = settings ?? getJourneySettings(guildId);
  const periodKey = mission.missionType === 'mission_sequence' ? 'season' : missionPeriod(mission, now, activeSettings);
  let progressUserId = String(userId);
  let team = null;
  if (mission.teamMode) {
    team = getTeamForUser(guildId, userId) ?? null;
    if (team) progressUserId = `team:${team.id}`;
  }
  const row = getDb()
    .prepare(
      `SELECT * FROM journey_mission_progress
        WHERE guild_id = ? AND season_id = ? AND mission_id = ? AND user_id = ? AND period_key = ?`,
    )
    .get(String(guildId), String(season.id), mission.id, progressUserId, periodKey);
  const progress = Math.min(mission.target, Math.max(0, Number(row?.progress ?? 0)));
  const completed = Boolean(row?.completed_at) || progress >= mission.target;
  const expired = Boolean(
    (mission.expiresAt && now > mission.expiresAt) || (mission.availableTo && now > mission.availableTo),
  );
  let status = 'active';
  if (!mission.enabled) status = 'locked';
  else if (mission.availableFrom && now < mission.availableFrom) status = 'locked';
  else if (season.status !== 'active') status = completed ? 'completed' : expired ? 'expired' : 'locked';
  else if (completed) status = 'completed';
  else if (expired) status = 'expired';
  else if (!missionWindowOpen(mission, now)) status = 'locked';
  else status = 'active';
  return {
    ...mission,
    progress,
    required: mission.target,
    complete: completed,
    status,
    periodKey,
    expiresAt: mission.expiresAt ?? mission.availableTo ?? season.endAt,
    verificationStatus: 'verified',
    progressUserId,
    teamLabel: team?.name ?? null,
  };
}

export function journeyMissionBoard({ guildId, userId, seasonId = null, now = Date.now() } = {}) {
  const season = resolveJourneySeason(guildId, seasonId, now);
  if (!season) return { season: null, missions: [], counts: {} };
  const settings = getJourneySettings(guildId);
  const missions = listJourneyMissions(guildId, { seasonId: season.id }).map((mission) =>
    missionViewForPlayer({ guildId, mission, userId, season, now, settings }),
  );
  const counts = {
    active: missions.filter((mission) => mission.status === 'active').length,
    completed: missions.filter((mission) => mission.status === 'completed').length,
    available: missions.filter((mission) => mission.status === 'active' && mission.progress === 0).length,
    locked: missions.filter((mission) => mission.status === 'locked').length,
    expired: missions.filter((mission) => mission.status === 'expired').length,
  };
  return { season, missions, counts };
}

export function journeySeasonArchive({ guildId, userId, now = Date.now() } = {}) {
  const seasons = getDb()
    .prepare("SELECT * FROM journey_seasons WHERE guild_id = ? AND status IN ('ended', 'archived') ORDER BY end_at DESC")
    .all(String(guildId))
    .map(seasonRow);
  return seasons.map((season) => {
    const passport = getJourneyPassport(guildId, season.id, userId);
    const stamps = passport ? listJourneyStamps({ guildId, userId, seasonId: season.id }) : [];
    const claims = passport ? listJourneyRewardClaims(guildId, { seasonId: season.id, userId, limit: 200 }) : [];
    return { season, passport, stamps, rewards: claims };
  });
}

export function journeySummary({ guildId, userId, seasonId = null, now = Date.now() } = {}) {
  const season = resolveJourneySeason(guildId, seasonId, now);
  if (!season) {
    return {
      season: null,
      passport: null,
      link: getLink(guildId, userId),
      level: null,
      missions: [],
      stamps: [],
      rewards: [],
      claims: [],
      community: [],
      archive: journeySeasonArchive({ guildId, userId, now }),
      streak: null,
    };
  }
  const isOpen = season.status === 'active';
  const passport = isOpen
    ? ensureJourneyPassport({ guildId, season, userId, now })
    : getJourneyPassport(guildId, season.id, userId);
  const points = passport?.points ?? 0;
  const level = levelProgress(season.id, points);
  const settings = getJourneySettings(guildId);
  const missions = listJourneyMissions(guildId, { seasonId: season.id }).map((mission) =>
    missionViewForPlayer({ guildId, mission, userId, season, now, settings }),
  );
  const stamps = passport ? listJourneyStamps({ guildId, userId, seasonId: season.id }) : [];
  const rewards = listJourneyRewards(guildId, season.id).map((reward) => {
    const claim = getDb()
      .prepare('SELECT * FROM journey_reward_claims WHERE guild_id = ? AND user_id = ? AND reward_key = ?')
      .get(String(guildId), String(userId), `milestone:${reward.id}`);
    return {
      ...reward,
      claim: claimRow(claim),
      unlocked: Boolean(passport && Number(passport.level) >= reward.level),
    };
  });
  const claims = passport ? listJourneyRewardClaims(guildId, { seasonId: season.id, userId, limit: 200 }) : [];
  const community = listJourneyCommunity(guildId, { seasonId: season.id, includeDisabled: false }).map((milestone) => {
    const contributed = Boolean(
      getDb()
        .prepare('SELECT 1 AS found FROM journey_community_contributions WHERE milestone_id = ? AND user_id = ? LIMIT 1')
        .get(milestone.id, String(userId)),
    );
    return { ...milestone, contributed };
  });
  return {
    season,
    passport,
    link: getLink(guildId, userId),
    points,
    level,
    completions: passport?.completedMissions ?? 0,
    missions,
    stamps,
    rewards,
    claims,
    community,
    archive: journeySeasonArchive({ guildId, userId, now }),
    streak: { daily: getJourneyStreak(guildId, season.id, userId, 'daily'), weekly: getJourneyStreak(guildId, season.id, userId, 'weekly') },
  };
}

export function journeyLevelView(seasonId, points) {
  return levelProgress(seasonId, points);
}

/* Keep the logger referenced for hook diagnostics. */
export function logJourneyHookFailure(label, error) {
  log.warn(`${label}: ${error?.message ?? error}`);
}
