/**
 * Unified KOBA event classifier.
 *
 * Every kill, downed, death, team, session, auth, chat, damage or world event
 * passes here once. The output keeps the original raw line and every field the
 * server did not supply stays null, with an explicit confidence value.
 */

import { createHash } from 'node:crypto';
import { environmentCause, isEntityId, isNpc, parseLine } from '../rcon/parser.js';
import { resolveEntity, resolveWeapon } from './catalog.js';
import { extractRawWeapon, rceWeaponCatalogueMeta } from './rce-weapons.js';

export const EVENT_SCHEMA_VERSION = 1;
export const PARSER_VERSION = 'koba-rce-intelligence/2';

function iso(ms) {
  return new Date(Number(ms) || Date.now()).toISOString();
}

/** One stable id for the same server event. Used for duplicate protection. */
export function eventIdFor(parts) {
  const key = [
    parts.server_id ?? '',
    parts.event_type ?? '',
    parts.occurred_at ?? '',
    parts.raw_event ?? '',
  ].join('|');
  return createHash('sha1').update(key).digest('hex').slice(0, 32);
}

function playerSide(side) {
  if (!side?.name && !side?.externalId) return null;
  const entity = resolveEntity(side.name, { entityId: side.entityId });
  if (entity) return entity;
  return {
    player_id: side.externalId ?? null,
    gamertag: side.name ?? null,
    entity_id: null,
    name: side.name ?? null,
    category: 'player',
    subtype: null,
    known: true,
  };
}

function environmentSide(cause) {
  return {
    player_id: null,
    gamertag: null,
    entity_id: null,
    name: cause,
    category: 'environmental',
    subtype: 'hazard',
    known: true,
  };
}

function resolveSideByName(name, externalId = null) {
  const clean = String(name ?? '').trim();
  const env = environmentCause(clean);
  if (env) return environmentSide(env);
  const entity = resolveEntity(clean, { entityId: null });
  if (entity) return entity;
  return {
    player_id: externalId ?? null,
    gamertag: clean || null,
    entity_id: null,
    name: clean || null,
    category: 'player',
    subtype: null,
    known: true,
  };
}

function baseEvent({
  guildId = null,
  serverId = null,
  source = 'rcon',
  platform = 'rust_console',
  eventType,
  classification,
  occurredAt = Date.now(),
  confidence = 'parsed',
  raw = '',
  format = 'rcon_parser',
}) {
  const timestamp = iso(occurredAt);
  return {
    schema_version: EVENT_SCHEMA_VERSION,
    event_id: eventIdFor({ server_id: serverId, event_type: eventType, occurred_at: timestamp, raw_event: raw }),
    guild_id: guildId,
    server_id: serverId,
    platform,
    provider: source,
    source,
    event_type: eventType,
    classification,
    timestamp,
    occurred_at: Number(occurredAt) || Date.now(),
    killer: null,
    victim: null,
    weapon: null,
    distance: null,
    cause: null,
    team_kill: false,
    confirmed_kill: eventType === 'kill',
    source_format: format,
    parser_version: PARSER_VERSION,
    confidence,
    raw_event: String(raw ?? '').slice(0, 4000),
    metadata: {},
  };
}

function isNonPlayer(side) {
  return Boolean(side && side.category && side.category !== 'player');
}

function weaponLookupMetadata(weapon, rawWeapon, { source, raw }) {
  const catalogueSource = rceWeaponCatalogueMeta()?.source ?? 'https://www.corrosionhour.com/rust-item-list/';
  if (!weapon) {
    return {
      raw: rawWeapon ?? null,
      resolution_status: rawWeapon ? 'unresolved' : 'missing',
      status: rawWeapon ? 'unresolved' : 'missing',
      resolution_reason: rawWeapon ? 'empty_or_sentinel_weapon_identifier' : 'no_weapon_identifier',
      event_source: source,
      parser_version: PARSER_VERSION,
      parser_result: rawWeapon == null ? null : { raw_weapon: rawWeapon },
      catalogue_lookup: null,
      catalogue_source: catalogueSource,
      raw_event: String(raw ?? '').slice(0, 2000),
    };
  }
  if (weapon.resolution_status === 'resolved') {
    return {
      raw: weapon.raw_identifier,
      normalized: weapon.normalized_identifier,
      resolution_status: 'resolved',
      status: 'resolved',
      resolution_method: weapon.resolution_method,
      resolution_reason: null,
      item_id: weapon.item_id,
      shortname: weapon.shortname,
      display_name: weapon.display_name,
      console_status: weapon.console_status,
      event_source: source,
      parser_version: PARSER_VERSION,
      parser_result: { raw_weapon: rawWeapon ?? null },
      catalogue_lookup: {
        matched: true,
        method: weapon.resolution_method,
        source: weapon.source ?? catalogueSource,
      },
      catalogue_source: weapon.source ?? catalogueSource,
    };
  }
  return {
    raw: weapon.raw_identifier,
    normalized: weapon.normalized_identifier,
    resolution_status: 'unresolved',
    status: 'unresolved',
    resolution_method: null,
    resolution_reason: weapon.resolution_reason,
    event_source: source,
    parser_version: PARSER_VERSION,
    parser_result: { raw_weapon: rawWeapon ?? null },
    catalogue_lookup: {
      matched: false,
      ...weapon.lookup,
    },
    catalogue_source: catalogueSource,
    raw_event: String(raw ?? '').slice(0, 2000),
  };
}

/**
 * Classifies one parsed event. `event` may come from the existing `parseLine()`
 * parser or from `parseProvidedPatternLine()`.
 */
export function classifyEvent(event, context = {}) {
  if (!event) return null;
  const occurredAt = Number(event.at) || Number(context.now) || Date.now();
  const serverId = event.serverId ?? context.serverId ?? null;
  const guildId = event.guildId ?? context.guildId ?? null;
  const source = context.source ?? 'rcon';
  const raw = event.raw ?? '';
  const format = event.format ?? 'rcon_parser';
  const unverifiedFormats = format === 'provided_pattern' || format === 'combat_tag';
  const confidence = context.verified === true ? 'verified' : unverifiedFormats ? 'pattern-unverified' : 'parsed';
  const common = { guildId, serverId, source, occurredAt, raw, format, confidence };

  if (event.kind === 'kill') {
    const killer = resolveSideByName(event.killer?.name, event.killer?.externalId);
    const victim = resolveSideByName(event.victim?.name, event.victim?.externalId);
    const rawWeapon = extractRawWeapon(event.weapon_raw ?? event.weaponRaw ?? event.weapon);
    const weapon = resolveWeapon(rawWeapon);
    const distance =
      event.distance == null || event.distance === '' || !Number.isFinite(Number(event.distance))
        ? null
        : Number(event.distance);
    const killerNpc = isNonPlayer(killer);
    const victimNpc = isNonPlayer(victim);
    let classification = 'pvp';

    if (killer?.category === 'environmental' || victim?.category === 'environmental') classification = 'environmental';
    else if (killerNpc && victimNpc) classification = 'npc';
    else if (killerNpc || victimNpc) {
      const unknown = [killer, victim].some(
        (side) => side?.category === 'unknown_entity' || side?.category === 'unknown_npc',
      );
      classification = unknown ? 'unknown' : 'pve';
    } else if (
      (killer?.gamertag && victim?.gamertag && killer.gamertag.toLowerCase() === victim.gamertag.toLowerCase()) ||
      (killer?.player_id && victim?.player_id && String(killer.player_id) === String(victim.player_id))
    ) {
      classification = 'suicide';
    }

    let teamKill = false;
    const killerTeam = context.killerTeamId ?? event.killerTeamId ?? null;
    const victimTeam = context.victimTeamId ?? event.victimTeamId ?? null;
    if (classification === 'pvp') {
      if (killerTeam && victimTeam && String(killerTeam) === String(victimTeam)) {
        teamKill = true;
      } else if (context.teamKill === true || event.teamKill === true) {
        teamKill = true;
      }
      if (teamKill) classification = 'teamkill';
    }

    const normalized = baseEvent({ ...common, eventType: 'kill', classification });
    normalized.killer = killer;
    normalized.victim = victim;
    normalized.weapon = weapon;
    normalized.distance = distance;
    normalized.team_kill = teamKill;
    normalized.confirmed_kill = true;
    normalized.metadata = {
      killer_is_npc: killerNpc,
      victim_is_npc: victimNpc,
      unresolved_entity: [killer, victim].some((side) => side?.known === false),
      coordinates: event.coordinates ?? null,
      raw_weapon: rawWeapon ?? null,
      weapon_lookup: weaponLookupMetadata(weapon, rawWeapon, { source, raw }),
    };
    return normalized;
  }

  if (event.kind === 'downed') {
    const normalized = baseEvent({ ...common, eventType: 'downed', classification: 'unknown' });
    normalized.killer = resolveSideByName(event.killer?.name, event.killer?.externalId);
    normalized.victim = resolveSideByName(event.victim?.name, event.victim?.externalId);
    normalized.confirmed_kill = false;
    normalized.metadata = { confirmed_kill: false, reason: 'downed event is not a confirmed kill' };
    return normalized;
  }

  if (event.kind === 'death') {
    const victim = resolveSideByName(event.victim?.name, event.victim?.externalId);
    const causeRaw = event.cause ?? event.weapon ?? null;
    const env = environmentCause(causeRaw);
    let classification = 'unknown';
    if (env) classification = /suicide/i.test(env) ? 'suicide' : 'environmental';
    else if (isNpc(causeRaw)) classification = 'pve';
    const normalized = baseEvent({ ...common, eventType: 'death', classification });
    normalized.victim = victim;
    normalized.cause = env ?? causeRaw ?? null;
    normalized.killer = env ? environmentSide(env) : isNpc(causeRaw) ? resolveSideByName(causeRaw) : null;
    normalized.metadata = { downed: false };
    return normalized;
  }

  if (event.kind === 'suicide') {
    const normalized = baseEvent({ ...common, eventType: 'death', classification: 'suicide' });
    normalized.victim = resolveSideByName(event.victim?.name, event.victim?.externalId);
    normalized.cause = 'Suicide';
    normalized.killer = environmentSide('Suicide');
    // The console's own suicide wording is verified; keep its classification.
    normalized.confidence = confidence;
    return normalized;
  }

  if (event.kind === 'environment') {
    const normalized = baseEvent({ ...common, eventType: 'death', classification: 'environmental' });
    normalized.victim = resolveSideByName(event.victim?.name, event.victim?.externalId);
    normalized.killer = environmentSide(event.cause ?? 'Environment');
    normalized.cause = event.cause ?? 'Environment';
    normalized.metadata = { coordinates: event.coordinates ?? null };
    return normalized;
  }

  if (event.kind === 'join' || event.kind === 'leave') {
    const normalized = baseEvent({ ...common, eventType: event.kind, classification: 'session' });
    normalized.victim = null;
    normalized.metadata = {
      player: playerSide(event.player),
      hasIp: Boolean(event.hasIp),
      reason: event.reason ?? null,
    };
    return normalized;
  }

  if (event.kind === 'team') {
    const normalized = baseEvent({ ...common, eventType: 'team', classification: 'team' });
    normalized.metadata = { player: playerSide(event.player), action: event.action ?? null };
    return normalized;
  }

  if (event.kind === 'auth') {
    const normalized = baseEvent({ ...common, eventType: 'auth', classification: 'auth' });
    normalized.metadata = { player: playerSide(event.player), entity: event.entity ?? null };
    return normalized;
  }

  if (event.kind === 'chat') {
    const normalized = baseEvent({ ...common, eventType: 'chat', classification: 'chat' });
    normalized.metadata = { player: playerSide(event.player), message: String(event.message ?? '').slice(0, 500) };
    return normalized;
  }

  if (event.kind === 'damage') {
    const normalized = baseEvent({ ...common, eventType: 'damage', classification: 'raid_damage' });
    normalized.killer = resolveSideByName(event.attacker?.name, event.attacker?.externalId);
    normalized.metadata = {
      structure: event.structure ?? null,
      damage: Number.isFinite(Number(event.damage)) ? Number(event.damage) : null,
      owner: event.owner?.name ?? null,
      victim: event.victim?.name ?? null,
      coordinates: event.coordinates ?? null,
    };
    return normalized;
  }

  if (event.kind === 'pve') {
    const normalized = baseEvent({ ...common, eventType: 'world_event', classification: 'world_event' });
    normalized.metadata = { subject: event.subject ?? null };
    return normalized;
  }

  if (event.kind === 'admin') {
    const normalized = baseEvent({ ...common, eventType: 'admin', classification: 'admin' });
    return normalized;
  }

  if (event.kind === 'note') {
    const normalized = baseEvent({ ...common, eventType: 'note', classification: 'chat' });
    normalized.metadata = { player: playerSide(event.player), message: String(event.message ?? '').slice(0, 500) };
    return normalized;
  }

  return null;
}

/** Classifies a raw console line through the supplied patterns or parseLine(). */
export function classifyRawLine(line, context = {}) {
  const parsed =
    context.parsed ??
    (() => {
      const provided = context.parseProvided?.(line, context);
      return provided ?? parseLine(line, context);
    })();
  return classifyEvent(parsed, { ...context, verified: context.verified === true });
}

export { isEntityId };
