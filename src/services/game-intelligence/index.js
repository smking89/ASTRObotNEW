/**
 * KOBA Game Intelligence: shared Rust Console Edition event service.
 *
 * Ingestion -> parser -> classifier -> deduplicated store -> event bus.
 * KOBA Bot, RIVALS, KOBA Pulse and the Dashboard read the same normalized
 * event schema through this module. Modules must not create separate parsers.
 */

import { createLogger } from '../../core/logger.js';
import { parseLine } from '../rcon/parser.js';
import { classifyEvent, EVENT_SCHEMA_VERSION, PARSER_VERSION } from './classifier.js';
import { parseProvidedPatternLine } from './patterns.js';
import { listUnresolvedWeaponEvents, insertGameEvent, recordEntityObservation } from '../../db/repositories/game-intelligence.js';

export { EVENT_SCHEMA_VERSION, PARSER_VERSION };
export { classifyEvent, classifyRawLine } from './classifier.js';
export { parseProvidedPatternLine } from './patterns.js';
export { resolveEntity, resolveWeapon, ENTITY_CATEGORIES } from './catalog.js';

const log = createLogger('game-intelligence');

const listeners = new Set();

/** Subscribes a consumer to normalized events. Returns an unsubscribe function. */
export function subscribeGameEvents(listener) {
  if (typeof listener !== 'function') throw new Error('A game event listener must be a function.');
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function publishGameEvent(event) {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch (error) {
      log.warn(`Game event listener failed for ${event.event_type}: ${error.message}`);
    }
  }
}

function observeEntity(event, side) {
  if (!side || !side.category || side.category === 'player') return;
  const rawEntity = side.raw ?? side.name ?? side.entity_id ?? null;
  if (!rawEntity || rawEntity === 'Unknown Entity' || rawEntity === 'Unknown NPC') return;
  recordEntityObservation({
    guildId: event.guild_id,
    serverId: event.server_id,
    rawEntity,
    name: side.name,
    category: side.category,
    resolved: side.known !== false,
    rawEvent: event.raw_event,
    at: event.occurred_at,
  });
}

function logUnresolvedWeapon(event) {
  const lookup = event?.metadata?.weapon_lookup;
  if (!lookup || lookup.resolution_status !== 'unresolved' || !lookup.raw) return;
  log.warn(
    `Unresolved weapon identifier "${lookup.raw}" from ${lookup.event_source ?? event.source ?? 'unknown'} ` +
      `(reason: ${lookup.resolution_reason ?? 'no_catalogue_match'}, parser: ${event.parser_version ?? 'unknown'}). ` +
      `Raw line: ${String(event.raw_event ?? '').slice(0, 300)}`,
  );
}

function storeAndPublish(event) {
  if (!event) return null;
  logUnresolvedWeapon(event);
  let stored = false;
  let duplicate = false;
  try {
    stored = insertGameEvent(event);
    duplicate = !stored;
  } catch (error) {
    log.warn(`Could not store ${event.event_type} event: ${error.message}`);
  }

  if (!duplicate) {
    try {
      if (event.event_type === 'kill' || event.event_type === 'death' || event.event_type === 'downed') {
        observeEntity(event, event.killer);
        observeEntity(event, event.victim);
      }
    } catch (error) {
      log.warn(`Entity observation failed: ${error.message}`);
    }
    publishGameEvent(event);
  }
  return { event, stored, duplicate };
}

/** Ingests one raw console line from RCON, GPORTAL or Nitrado. */
export function ingestConsoleLine({
  line,
  guildId = null,
  serverId = null,
  provider = 'rcon',
  platform = 'rust_console',
  now = Date.now(),
  verified = false,
} = {}) {
  const text = String(line ?? '').replace(/\u0000/g, '').trim();
  if (!text) return null;
  const context = { guildId, serverId, now, at: now };
  const parsed = parseProvidedPatternLine(text, context) ?? parseLine(text, context);
  if (!parsed) return null;
  const event = classifyEvent(parsed, { guildId, serverId, source: provider, platform, now, verified });
  return storeAndPublish(event);
}

/** Ingests an event already parsed by the telemetry parser. */
export function ingestParsedEvent({ server, event, now = Date.now(), verified = false } = {}) {
  if (!event) return null;
  const normalized = classifyEvent(event, {
    guildId: event.guildId ?? server?.guildId ?? null,
    serverId: server?.serverId ?? event.serverId ?? null,
    source: 'rcon',
    now,
    verified,
  });
  return storeAndPublish(normalized);
}

/** Read helper for future KOBA consumers. */
export { listGameEvents, getGameEvent, listQuickChatRewards, listUnresolvedWeaponEvents } from '../../db/repositories/game-intelligence.js';
