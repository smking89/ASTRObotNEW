import { createHash } from 'node:crypto';
import { RCON_EVENT_MAP, UCORD_EVENT_TYPES } from '../config/ucord.js';
import { applyUcordStats } from './ucord-player-stats.js';
import { handleUcordRewards } from './ucord-rewards.js';
import { recordUcordIntel } from './ucord-intel.js';
import { handleUcordAutomations } from './ucord-automations.js';
import { createLogger } from '../core/logger.js';
import {
  countUcordEvents,
  insertUcordEvent,
  latestUcordEvent,
  latestUcordEventForPlayer,
  listUcordEvents,
  ucordActivityForPlayer,
  ucordDeathsForPlayer,
} from '../db/repositories/ucord-events.js';

/**
 * UCORD normalization and storage.
 *
 * The engine only stores what a source actually sent. `verification` is
 * `confirmed` for direct console lines and `inferred` for derived signals.
 * An unknown source or event type is refused, not guessed.
 */

const log = createLogger('ucord');
const SOURCES = new Set(['rcon_line', 'rcon_poll', 'provider_api', 'inferred']);
const MAX_FUTURE_MS = 5 * 60_000;
const DAY_MS = 24 * 3_600_000;

const text = (value, max = 100) => {
  const clean = String(value ?? '').trim();
  return clean ? clean.slice(0, max) : null;
};

const clampConfidence = (value, fallback) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(1, Math.max(0, number));
};

export function ucordEventId(parts) {
  return createHash('sha1')
    .update(
      [
        parts.guildId,
        parts.serverId ?? '',
        parts.type,
        parts.source,
        parts.occurredAt,
        parts.playerName ?? '',
        parts.targetPlayerName ?? '',
        parts.raw ?? '',
      ].join('|'),
    )
    .digest('hex');
}

/**
 * Checks one event and returns `{ ok, event }` or `{ ok: false, reason }`.
 * Pure: the smoke and UCORD tests call it without a database.
 */
export function normalizeUcordEvent(input, { now = Date.now() } = {}) {
  if (!input || typeof input !== 'object') return { ok: false, reason: 'event is not an object' };

  const guildId = text(input.guildId, 32);
  if (!guildId) return { ok: false, reason: 'missing guild id' };

  const type = String(input.type ?? '');
  if (!UCORD_EVENT_TYPES.includes(type)) return { ok: false, reason: `unknown event type ${type || '(empty)'}` };

  const source = String(input.source ?? '');
  if (!SOURCES.has(source)) return { ok: false, reason: `unknown event source ${source || '(empty)'}` };

  const occurredAt = Number(input.occurredAt);
  if (!Number.isFinite(occurredAt) || occurredAt <= 0) return { ok: false, reason: 'invalid event time' };
  if (occurredAt > now + MAX_FUTURE_MS) return { ok: false, reason: 'event is in the future' };

  const payload = input.payload === undefined ? {} : input.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, reason: 'event payload is not an object' };
  }

  let safePayload;
  try {
    safePayload = JSON.parse(JSON.stringify(payload));
  } catch {
    return { ok: false, reason: 'event payload cannot be stored' };
  }
  if (safePayload.raw) safePayload.raw = String(safePayload.raw).slice(0, 2000);

  const verification = source === 'inferred' ? 'inferred' : 'confirmed';
  const event = {
    guildId,
    serverId: text(input.serverId, 32),
    provider: text(input.provider, 40) ?? 'rcon',
    type,
    source,
    verification,
    confidence: clampConfidence(input.confidence, verification === 'confirmed' ? 1 : 0.5),
    playerId: text(input.playerId, 32),
    playerName: text(input.playerName),
    targetPlayerId: text(input.targetPlayerId, 32),
    targetPlayerName: text(input.targetPlayerName),
    occurredAt: Math.trunc(occurredAt),
    receivedAt: now,
    payload: safePayload,
  };
  event.eventId = ucordEventId({ ...event, raw: safePayload.raw ?? '' });
  return { ok: true, event };
}

/**
 * Post-insert pipeline for one new confirmed row: stats first, then rewards.
 * Each step is guarded, because a stat or reward fault must never block the
 * RCON reader or the killfeed. Rewards are async and are not awaited.
 */
export function processUcordEvent(event, options = {}) {
  let stats = null;
  try {
    stats = applyUcordStats(event);
  } catch (error) {
    log.warn(`stats failed for ${event?.type}: ${error.message}`);
  }

  let intel = null;
  try {
    intel = recordUcordIntel(event);
  } catch (error) {
    log.warn(`intel failed for ${event?.type}: ${error.message}`);
  }

  let rewards = null;
  try {
    const pending = handleUcordRewards(event, options);
    if (pending && typeof pending.then === 'function') {
      pending.catch((error) => log.warn(`rewards failed for ${event?.type}: ${error.message}`));
    } else {
      rewards = pending;
    }
  } catch (error) {
    log.warn(`rewards failed for ${event?.type}: ${error.message}`);
  }

  let automations = null;
  try {
    automations = handleUcordAutomations(event, options);
    // The live stream does not wait for a send, but the promise stays visible
    // to a caller (and to tests) and a failed send is logged, not dropped.
    if (automations && typeof automations.then === 'function') {
      automations = automations.catch((error) => {
        log.warn(`automations failed for ${event?.type}: ${error.message}`);
        return 'error';
      });
    }
  } catch (error) {
    log.warn(`automations failed for ${event?.type}: ${error.message}`);
  }

  return { stats, intel, rewards, automations };
}

/** Stores a normalized event. A repeated event id is ignored. */
export function recordUcordEvent(event, options = {}) {
  const stored = insertUcordEvent(event);
  if (stored) processUcordEvent(event, options);
  return stored;
}

/**
 * Maps one parsed RCON telemetry event into UCORD.
 *
 * Chat and zone lines are not stored: chat is private, and the zone markers are
 * commands for the booth and portal features, not intelligence.
 */
export function recordTelemetryEvent(server, raw, options = {}) {
  const mapping = RCON_EVENT_MAP[raw?.kind];
  if (!mapping) return { stored: false, reason: 'event type is not mapped' };

  const person = mapping.player ? raw[mapping.player] : null;
  const target = mapping.target ? raw[mapping.target] : null;

  const payload = {};
  if (raw.weapon) payload.weapon = String(raw.weapon).slice(0, 100);
  if (raw.cause) payload.cause = String(raw.cause).slice(0, 100);
  if (raw.structure) payload.structure = String(raw.structure).slice(0, 100);
  if (raw.subject) payload.subject = String(raw.subject).slice(0, 100);
  if (raw.damage != null && Number.isFinite(Number(raw.damage))) payload.damage = Number(raw.damage);
  if (raw.distance != null && Number.isFinite(Number(raw.distance))) payload.distance = Number(raw.distance);
  if (raw.coordinates?.grid) payload.grid = String(raw.coordinates.grid).slice(0, 40);
  // A damage line names the owner. The router marks whether that owner was in
  // the console player list, so an offline risk note is clearly inferred.
  if (raw.ownerOnline === true || raw.ownerOnline === false) payload.ownerOnline = raw.ownerOnline;
  if (raw.npc) payload.npc = true;
  if (raw.raw) payload.raw = String(raw.raw).slice(0, 2000);

  const normalized = normalizeUcordEvent({
    guildId: raw.guildId,
    serverId: server?.serverId ?? server?.id ?? null,
    provider: 'rcon',
    type: mapping.type,
    source: 'rcon_line',
    occurredAt: Number(raw.at) || Date.now(),
    playerName: person?.name,
    targetPlayerName: target?.name,
    payload,
  });
  if (!normalized.ok) return { stored: false, reason: normalized.reason };

  return { stored: recordUcordEvent(normalized.event, options), reason: null, event: normalized.event };
}

/** Small read model for staff panels. */
export function ucordSummary(guildId, { now = Date.now() } = {}) {
  const latest = latestUcordEvent(guildId);
  return {
    total: countUcordEvents(guildId),
    lastDay: countUcordEvents(guildId, now - DAY_MS),
    lastAt: latest ? Number(latest.occurred_at) : null,
    lastType: latest?.event_type ?? null,
    lastServerId: latest?.server_id ?? null,
    recent: listUcordEvents(guildId, 5),
  };
}

/**
 * Verified console activity for one linked gamertag.
 *
 * The name match is case-insensitive and inside one guild. A player with no
 * stored event returns null, so a profile shows "no verified events" instead
 * of a zero that looks like a real count.
 */
export function playerActivity(guildId, gamertag, { now = Date.now(), windowMs = 7 * DAY_MS } = {}) {
  const name = String(gamertag ?? '').trim();
  if (!name) return null;

  const since = now - windowMs;
  const rows = ucordActivityForPlayer(guildId, name, since);
  const latest = latestUcordEventForPlayer(guildId, name);
  if (rows.length === 0 && !latest) return null;

  const counts = { kills: 0, deaths: 0, joins: 0 };
  let events = 0;
  for (const row of rows) {
    const count = Number(row.count ?? 0);
    events += count;
    if (row.event_type === 'player_kill') counts.kills += count;
    else if (row.event_type === 'player_death') counts.deaths += count;
    else if (row.event_type === 'player_connected') counts.joins += count;
  }

  // A PvP death is a kill event where this player is the victim.
  const pvpDeaths = ucordDeathsForPlayer(guildId, name, since);
  counts.deaths += pvpDeaths;
  events += pvpDeaths;

  return {
    ...counts,
    events,
    windowMs,
    lastAt: latest ? Number(latest.occurred_at) : null,
    lastType: latest?.event_type ?? null,
  };
}
