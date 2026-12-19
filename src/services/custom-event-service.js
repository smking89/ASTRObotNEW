import { ButtonStyle } from 'discord.js';
import { createHash } from 'node:crypto';
import { COLORS } from '../config/constants.js';
import { buildEntitySpawnCommand } from '../config/entities.js';
import {
  ALLOWED_EVENT_ENTITIES,
  ALLOWED_MODIFIER_TYPES,
  DEFAULT_MODIFIER_PRESETS,
  DEFAULT_ORE_RATIO,
  EVENT_OPTION_DEFAULTS,
  EVENT_TYPE_DEFAULTS,
  canonicalizeEventOptionInput,
  normalizeEventOptions,
} from '../config/event-schema.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { getDb } from '../db/index.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { addPlayerStat } from '../db/repositories/players.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, row } from '../ui/components.js';
import { formatCoins, gridRef, relativeTimestamp } from '../utils/format.js';
import { uniqueId } from '../utils/random.js';
import { sendGameSay } from './action-engine.js';
import { adminScopeBlockSummary, interceptRconAdminScope } from './admin-scope.js';
import { credit } from './economy-service.js';
import { recordEventWin } from './history-service.js';
import { buildKitCommand } from './kit-service.js';
import {
  eventChatPhraseLists,
  eventChatTriggerProblems,
  reservedEventChatSystems,
} from './chat-trigger-service.js';
import { positionForUser } from './player-pose.js';
import { recordPassportEvent } from './passport-service.js';
import { recordJourneyEvent } from './journey-service.js';
import { recordDangerPoint } from './danger-heatmap-service.js';
import { trackedPosition } from './position-tracker.js';
import { chatTriggerKey, parseQuickChatTrigger, weaponMatchesTier } from './rcon/parser.js';
import { buildItemCommand } from './rust-items.js';
import {
  activeTheBoothRound,
  endTheBoothRound,
  readTheBooth,
  startTheBoothRound,
  theBoothProblems,
} from './the-booth-service.js';
import { addZone, listZones } from './zone-service.js';
import { buildTeleportCommand } from './zones/portal-domes.js';
import { runZoneCommands } from './zones/zone-store.js';

import { icon } from '../ui/icons.js';
const log = createLogger('custom-events');

export const CUSTOM_EVENT_DEFS = Object.freeze({
  node_pyramid: Object.freeze({
    id: 'node_pyramid',
    label: 'Node Pyramid',
    emoji: '🔺',
    description: 'Spawn a pyramid of stone, metal and sulfur nodes for players to farm.',
    points: Object.freeze([{ key: 'center', label: 'Center' }]),
  }),
  node_houses: Object.freeze({
    id: 'node_houses',
    label: 'Node Houses',
    emoji: '🏠',
    description: 'Spawn timed ore waves inside saved Node Houses, open RF doors and reset the cooldown.',
    points: Object.freeze([{ key: 'center', label: 'Fallback center' }]),
    defaultDuration: 15,
  }),
  bridge_building: Object.freeze({
    id: 'bridge_building',
    label: 'Bridge Building',
    emoji: '🌉',
    description: 'Teleport players to the start. The first player to reach the finish point wins.',
    points: Object.freeze([
      { key: 'start', label: 'Start' },
      { key: 'finish', label: 'Finish' },
    ]),
  }),
  gun_game: Object.freeze({
    id: 'gun_game',
    label: 'Gun Game',
    emoji: '🔫',
    description: 'Gather players in the arena for a Gun Game round with a configurable weapon ladder.',
    points: Object.freeze([{ key: 'center', label: 'Arena' }]),
  }),
  docked_cargo: Object.freeze({
    id: 'docked_cargo',
    label: 'Docked Cargo',
    emoji: '🚢',
    description: 'Spawn a cargo ship at the dock point with countdown alerts for the loot fight.',
    points: Object.freeze([{ key: 'center', label: 'Dock' }]),
  }),
  alpha_pack: Object.freeze({
    id: 'alpha_pack',
    label: 'Alpha Pack / Beast Guard',
    emoji: '🐺',
    description: 'Spawn a hackable crate or supply drop surrounded by bears and wolves.',
    points: Object.freeze([{ key: 'center', label: 'Crate point' }]),
  }),
  shark_infestation: Object.freeze({
    id: 'shark_infestation',
    label: 'Shark Infestation',
    emoji: '🦈',
    description: 'Spawn a locked crate offshore surrounded by sharks.',
    points: Object.freeze([{ key: 'center', label: 'Crate point' }]),
  }),
  boss_madness: Object.freeze({
    id: 'boss_madness',
    label: 'Boss Madness',
    emoji: '💥',
    description: 'Spawn multiple Bradley APCs or Patrol Helicopters. The killing blow pays coins.',
    points: Object.freeze([{ key: 'center', label: 'Spawn point' }]),
    defaultDuration: 20,
  }),
  most_wanted: Object.freeze({
    id: 'most_wanted',
    label: 'Most Wanted',
    emoji: '🎯',
    description: 'A random online player gets a kit and a bounty. Kill them or survive the timer.',
    points: Object.freeze([]),
    defaultDuration: 15,
  }),
  fallout_nuke: Object.freeze({
    id: 'fallout_nuke',
    label: 'Fallout Nuke',
    emoji: '☢️',
    description: 'Timed fallout event with countdown alerts and loot crates/supply drops.',
    points: Object.freeze([{ key: 'center', label: 'Impact point' }]),
  }),
  booth: Object.freeze({
    id: 'booth',
    label: 'The Booth',
    emoji: '🎲',
    description: 'The colour booth game. Step into a booth for a loot kit or death.',
    points: Object.freeze([]),
    booth: true,
  }),
  shrinking_ring: Object.freeze({
    id: 'shrinking_ring',
    label: 'Shrinking Radiation Ring',
    emoji: '☢️',
    description: 'A radiation zone shrinks on a timer. Stay inside or take radiation damage.',
    points: Object.freeze([{ key: 'center', label: 'Ring center' }]),
    defaultDuration: 15,
  }),
  timed_modifiers: Object.freeze({
    id: 'timed_modifiers',
    label: 'Timed Modifier Event',
    emoji: '⏱️',
    description: 'Apply temporary server modifiers, then restore the previous modifiers when the event ends.',
    points: Object.freeze([]),
    defaultDuration: 15,
  }),
  hot_zone: Object.freeze({
    id: 'hot_zone',
    label: 'Rotating Hot Zone',
    emoji: '🔥',
    description: 'A hot zone rotates between saved points. Kills inside the zone score and pay coins.',
    points: Object.freeze([{ key: 'center', label: 'Fallback zone' }]),
    defaultDuration: 30,
  }),
  treasure_hunt: Object.freeze({
    id: 'treasure_hunt',
    label: 'Treasure Hunt',
    emoji: '🗺️',
    description: 'A hidden crate spawns and clues point to its grid. The first player to claim it near the crate wins.',
    points: Object.freeze([{ key: 'center', label: 'Search center' }]),
    defaultDuration: 20,
  }),
  vehicle_rally: Object.freeze({
    id: 'vehicle_rally',
    label: 'Vehicle Rally',
    emoji: '🏎️',
    description: 'Spawn vehicles at the start. Reach each checkpoint in order and post the fastest time.',
    points: Object.freeze([
      { key: 'start', label: 'Start' },
      { key: 'finish', label: 'Finish' },
    ]),
    defaultDuration: 20,
  }),
  wipe_eve: Object.freeze({
    id: 'wipe_eve',
    label: 'Wipe Eve Director',
    emoji: '🧨',
    description: 'Run a wipe-eve timetable of server events and temporary modifiers, then restore modifiers.',
    points: Object.freeze([]),
    defaultDuration: 60,
  }),
});

export const CUSTOM_EVENT_TYPES = Object.freeze(Object.keys(CUSTOM_EVENT_DEFS));
const POINT_COLUMNS = Object.freeze({
  center: ['center_x', 'center_y', 'center_z'],
  start: ['start_x', 'start_y', 'start_z'],
  finish: ['finish_x', 'finish_y', 'finish_z'],
});
const DEFAULT_NODE_LAYERS = 3;
const DEFAULT_NODE_SPACING = 4;
const NODE_LAYER_HEIGHT = 2.5;
const STAND_OFFSET = 0.75;
const MAX_NODE_COMMANDS = 120;
const ORE_ENTRIES = Object.freeze([
  ['stone', 'stone-ore'],
  ['metal', 'metal-ore'],
  ['sulfur', 'sulfur-ore'],
]);

const clampNumber = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
};
const round = (value) => Math.round(Number(value) * 100) / 100;

function parseJson(raw, fallback = {}) {
  if (!raw) return { ...fallback };
  if (typeof raw === 'object') return Array.isArray(raw) ? [...raw] : { ...raw };
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : { ...fallback };
  } catch {
    return { ...fallback };
  }
}

function parseOptions(raw) {
  return parseJson(raw, {});
}

export function eventDef(type) {
  return CUSTOM_EVENT_DEFS[String(type ?? '')] ?? null;
}

export function normalizeEventConfig(row, type) {
  const source = row ?? {};
  const def = eventDef(type);
  const point = (prefix) => {
    const x = source[`${prefix}_x`];
    const y = source[`${prefix}_y`];
    const z = source[`${prefix}_z`];
    if (x == null || y == null || z == null) return null;
    const pointValue = { x: Number(x), y: Number(y), z: Number(z) };
    return Object.values(pointValue).every(Number.isFinite) ? pointValue : null;
  };
  const fallbackDuration = def?.defaultDuration ?? 30;
  return {
    guildId: String(source.guild_id ?? source.guildId ?? ''),
    type: String(type ?? source.event_type ?? ''),
    enabled: source.enabled === undefined ? true : Boolean(source.enabled),
    prize: Math.max(0, Math.trunc(Number(source.prize) || 0)),
    durationMinutes: Math.max(
      1,
      Math.min(720, Math.trunc(Number(source.duration_minutes ?? source.durationMinutes) || fallbackDuration)),
    ),
    radius: Math.max(1, Math.min(100, Number(source.radius) || 10)),
    channelId: source.channel_id ? String(source.channel_id) : null,
    center: point('center'),
    start: point('start'),
    finish: point('finish'),
    options: normalizeEventOptions(type, parseOptions(source.options)),
    updatedAt: Number(source.updated_at ?? source.updatedAt) || 0,
  };
}

export function getCustomEventConfig(guildId, type) {
  const row = getDb()
    .prepare('SELECT * FROM custom_event_configs WHERE guild_id = ? AND event_type = ?')
    .get(String(guildId), String(type));
  return normalizeEventConfig(row, type);
}

export function listCustomEventConfigs(guildId) {
  const rows = getDb().prepare('SELECT * FROM custom_event_configs WHERE guild_id = ?').all(String(guildId));
  const byType = new Map(rows.map((row) => [row.event_type, row]));
  return CUSTOM_EVENT_TYPES.map((type) => normalizeEventConfig(byType.get(type), type));
}

export function saveCustomEventConfig(guildId, type, patch = {}) {
  if (!eventDef(type)) throw new ValidationError('Unknown event type.');
  const current = getCustomEventConfig(guildId, type);
  const patchOptions = typeof patch.options === 'object' && patch.options ? patch.options : {};
  // Canonicalize YAML/JSON aliases and snake_case keys into explicit flat edits.
  // An explicit patch field only replaces the fields it names, so unrelated
  // saved settings stay intact.
  const explicitOptions = canonicalizeEventOptionInput(patchOptions);
  const mergedOptions = patch.options === undefined ? current.options : { ...current.options, ...explicitOptions };
  const next = normalizeEventConfig(
    {
      guild_id: guildId,
      event_type: type,
      enabled: patch.enabled ?? current.enabled,
      prize: patch.prize ?? current.prize,
      duration_minutes: patch.durationMinutes ?? current.durationMinutes,
      radius: patch.radius ?? current.radius,
      channel_id: patch.channelId === undefined ? current.channelId : patch.channelId,
      center_x: (patch.center !== undefined ? patch.center : current.center)?.x ?? null,
      center_y: (patch.center !== undefined ? patch.center : current.center)?.y ?? null,
      center_z: (patch.center !== undefined ? patch.center : current.center)?.z ?? null,
      start_x: (patch.start !== undefined ? patch.start : current.start)?.x ?? null,
      start_y: (patch.start !== undefined ? patch.start : current.start)?.y ?? null,
      start_z: (patch.start !== undefined ? patch.start : current.start)?.z ?? null,
      finish_x: (patch.finish !== undefined ? patch.finish : current.finish)?.x ?? null,
      finish_y: (patch.finish !== undefined ? patch.finish : current.finish)?.y ?? null,
      finish_z: (patch.finish !== undefined ? patch.finish : current.finish)?.z ?? null,
      options: mergedOptions,
      updated_at: Date.now(),
    },
    type,
  );
  const triggersChanged =
    chatTriggerKey(next.options.quickChatJoin) !== chatTriggerKey(current.options.quickChatJoin) ||
    chatTriggerKey(next.options.quickChatLeave) !== chatTriggerKey(current.options.quickChatLeave);
  if (!eventDef(type)?.booth && next.enabled && triggersChanged) {
    const triggerProblems = eventChatTriggerProblems(type, next);
    if (triggerProblems.length > 0) throw new ValidationError(triggerProblems[0]);
  }

  getDb()
    .prepare(
      `INSERT INTO custom_event_configs
        (guild_id, event_type, enabled, prize, duration_minutes, radius, channel_id,
         center_x, center_y, center_z, start_x, start_y, start_z, finish_x, finish_y, finish_z, options, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guild_id, event_type) DO UPDATE SET
         enabled = excluded.enabled,
         prize = excluded.prize,
         duration_minutes = excluded.duration_minutes,
         radius = excluded.radius,
         channel_id = excluded.channel_id,
         center_x = excluded.center_x, center_y = excluded.center_y, center_z = excluded.center_z,
         start_x = excluded.start_x, start_y = excluded.start_y, start_z = excluded.start_z,
         finish_x = excluded.finish_x, finish_y = excluded.finish_y, finish_z = excluded.finish_z,
         options = excluded.options,
         updated_at = excluded.updated_at`,
    )
    .run(
      String(guildId),
      String(type),
      next.enabled ? 1 : 0,
      next.prize,
      next.durationMinutes,
      next.radius,
      next.channelId,
      next.center?.x ?? null,
      next.center?.y ?? null,
      next.center?.z ?? null,
      next.start?.x ?? null,
      next.start?.y ?? null,
      next.start?.z ?? null,
      next.finish?.x ?? null,
      next.finish?.y ?? null,
      next.finish?.z ?? null,
      JSON.stringify(next.options ?? {}),
      Date.now(),
    );
  return next;
}

export function saveEventPoint({ guildId, type, point, x, y, z }) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  if (!def.points.some((entry) => entry.key === point)) throw new ValidationError('That point does not belong to this event.');
  if (![x, y, z].every((value) => Number.isFinite(Number(value)))) {
    throw new ValidationError('The server did not report three position numbers.');
  }
  return saveCustomEventConfig(guildId, type, { [point]: { x: Number(x), y: Number(y), z: Number(z) } });
}

export function clearEventPoint({ guildId, type, point }) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  if (!def.points.some((entry) => entry.key === point)) throw new ValidationError('That point does not belong to this event.');
  return saveCustomEventConfig(guildId, type, { [point]: null });
}

/** Adds one saved Node House coordinate set. */
export function addNodeHousePoint({ guildId, x, y, z, label = null }) {
  if (![x, y, z].every((value) => Number.isFinite(Number(value)))) {
    throw new ValidationError('The server did not report three position numbers.');
  }
  const config = getCustomEventConfig(guildId, 'node_houses');
  const houses = [...(config.options.houses ?? [])];
  if (houses.length >= 20) throw new ValidationError('A Node Houses event can store up to 20 houses.');
  const entry = { x: Number(x), y: Number(y), z: Number(z) };
  if (label) entry.label = String(label).slice(0, 40);
  houses.push(entry);
  return saveCustomEventConfig(guildId, 'node_houses', { options: { houses } });
}

export function clearNodeHouses({ guildId }) {
  return saveCustomEventConfig(guildId, 'node_houses', { options: { houses: [] } });
}

export function eventHouses(config) {
  const saved = Array.isArray(config?.options?.houses) ? config.options.houses.filter(Boolean) : [];
  if (saved.length > 0) return saved;
  return config?.center ? [{ ...config.center, label: 'Fallback center' }] : [];
}

/** Rotation points for the Rotating Hot Zone event. */
export function eventHotZonePoints(config) {
  const saved = Array.isArray(config?.options?.hotZones) ? config.options.hotZones.filter(Boolean) : [];
  if (saved.length > 0) return saved;
  return config?.center ? [{ ...config.center }] : [];
}

/** Ordered checkpoints for the Vehicle Rally event (saved checkpoints then finish). */
export function eventRallyCheckpoints(config) {
  const middle = Array.isArray(config?.options?.checkpoints) ? config.options.checkpoints.filter(Boolean) : [];
  const points = [...middle];
  if (config?.finish) points.push(config.finish);
  return points;
}

const WIPE_TIMETABLE_EVENTS = new Set(['event_airdrop', 'event_cargoheli', 'event_cargoship', 'event_helicopter']);

/** Parses ``10:event_airdrop,5:event_cargoheli,1:event_cargoship`` into sorted steps. */
export function parseWipeTimetable(raw) {
  const steps = [];
  const seen = new Set();
  for (const token of String(raw ?? '').split(/[;,\n]+/)) {
    const [minuteText, eventText] = token.split(':').map((part) => part.trim());
    const minutes = Number(minuteText);
    const eventName = String(eventText ?? '').toLowerCase();
    if (!Number.isFinite(minutes) || minutes < 0 || minutes > 720 || !WIPE_TIMETABLE_EVENTS.has(eventName)) continue;
    const key = `${minutes}:${eventName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    steps.push({ minutes: Math.trunc(minutes), event: eventName });
  }
  return steps.sort((a, b) => b.minutes - a.minutes);
}

/** Parses a modifiers.listallmodifiers reply into safe restore entries. */
export function parseModifierList(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return { ok: true, modifiers: [] };
  if (/^(?:no|none|empty|0)\b/i.test(text) || /no modifiers|no active modifiers/i.test(text)) {
    return { ok: true, modifiers: [] };
  }
  const modifiers = [];
  const pushModifier = (item, modifier, scale) => {
    const key = String(modifier).toLowerCase();
    if (!ALLOWED_MODIFIER_TYPES.includes(key)) return;
    modifiers.push({
      item: String(item).slice(0, 80),
      modifier: key,
      scale: Math.max(0.1, Math.min(10, Number(scale) || 1)),
    });
  };
  for (const rawLine of text.split(/[\r\n;]+/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // Live RCON format: `wood|gather = 3|collection = 3|`.
    if (line.includes('|')) {
      const parts = line.split('|').map((part) => part.trim()).filter(Boolean);
      if (parts.length >= 2) {
        const item = parts[0];
        let parsedGroup = false;
        for (const part of parts.slice(1)) {
          const grouped = /^([A-Za-z]+)\s*=\s*([0-9]+(?:\.[0-9]+)?)$/.exec(part);
          if (!grouped) continue;
          const before = modifiers.length;
          pushModifier(item, grouped[1], grouped[2]);
          if (modifiers.length > before) parsedGroup = true;
        }
        if (parsedGroup) continue;
      }
    }
    const match = /["']?([A-Za-z0-9_.\-]+)["']?\s*(?:[:=,\-]|->|\s)\s*(collection|cookamount|cookspeed|craftspeed|crafttime|gather|loot|tool|workbenchlevel)\s*(?:[:=,\-]|->|\s)\s*["']?([0-9]+(?:\.[0-9]+)?)/i.exec(line);
    if (!match) continue;
    pushModifier(match[1], match[2], match[3]);
  }
  if (modifiers.length === 0) return { ok: false, modifiers: [] };
  return { ok: true, modifiers };
}

function safeQuoted(value) {
  return String(value ?? '').replaceAll('"', "'").replaceAll(/[\r\n]/g, ' ').trim();
}

export function buildSetModifierCommands(modifiers = []) {
  return (Array.isArray(modifiers) ? modifiers : [])
    .filter((entry) => entry && entry.item && ALLOWED_MODIFIER_TYPES.includes(entry.modifier))
    .map(
      (entry) =>
        `modifiers.setmodifier "${safeQuoted(entry.item)}" ${entry.modifier} "${Math.max(0.1, Math.min(10, Number(entry.scale) || 1))}"`,
    );
}

export function buildRestoreModifierCommands(snapshot = []) {
  return ['modifiers.clearmodifiers', ...buildSetModifierCommands(snapshot)];
}

/** Builds native Rust custom-zone commands for the shrinking ring and hot zone. */
export function buildEventZoneCommands({ type, eventId, point, radius, radiationDamage = 0 }) {
  if (!point || !['shrinking_ring', 'hot_zone'].includes(type)) return { zoneName: null, commands: [] };
  const suffix = String(eventId ?? 'event').replace(/[^A-Za-z0-9]/g, '').slice(-10);
  const zoneName = safeQuoted(`${type === 'shrinking_ring' ? 'Astro Ring' : 'Astro Hot Zone'} ${suffix}`).slice(0, 60);
  const r = Math.max(2, Number(radius) || 10);
  const damage = Math.max(0, Math.min(100, Number(radiationDamage) || 0));
  const commands = [
    `zones.createcustomzone "${zoneName}" (${round(point.x)},${round(point.y)},${round(point.z)}) 0 Sphere ${round(r)} 0 0 ${damage} 0 0`,
    `zones.editcustomzone "${zoneName}" showarea 1`,
    `zones.editcustomzone "${zoneName}" color (${type === 'shrinking_ring' ? '255,80,0' : '255,196,0'})`,
    `zones.editcustomzone "${zoneName}" showchatmessage 1`,
    `zones.editcustomzone "${zoneName}" entermessage "${type === 'shrinking_ring' ? 'Radiation Ring: stay inside!' : 'Hot Zone: kills here score double!'}"`,
    `zones.editcustomzone "${zoneName}" leavemessage "${type === 'shrinking_ring' ? 'You left the safe ring!' : 'You left the Hot Zone.'}"`,
  ];
  return { zoneName, commands };
}

function pickTreasurePoint(config) {
  const saved = Array.isArray(config?.options?.treasurePoints) ? config.options.treasurePoints.filter(Boolean) : [];
  if (saved.length > 0) return { ...saved[Math.floor(Math.random() * saved.length)] };
  const center = config?.center;
  if (!center) return null;
  const radius = Math.max(5, Number(config.radius) || 20);
  const angle = Math.random() * Math.PI * 2;
  const distance = radius * (0.35 + Math.random() * 0.6);
  return {
    x: Number(center.x) + Math.cos(angle) * distance,
    y: Number(center.y),
    z: Number(center.z) + Math.sin(angle) * distance,
  };
}

function eventModifierList(config) {
  return Array.isArray(config?.options?.modifiers) ? config.options.modifiers : [];
}

/** Winner chosen by event progress when an event expires without a manual pick. */
function eventProgressWinner(active, config) {
  const participants = active.participants ?? customEventParticipants(active.id);
  if (active.event_type === 'hot_zone') {
    const top = [...participants].sort((a, b) => (Number(b.kills) || 0) - (Number(a.kills) || 0))[0];
    return top && (Number(top.kills) || 0) > 0 ? top.user_id : null;
  }
  if (active.event_type === 'shrinking_ring') {
    const eliminated = new Set(active.state?.eliminated ?? []);
    const alive = participants.filter((entry) => !eliminated.has(String(entry.user_id)));
    if (alive.length === 1) return alive[0].user_id;
    // Position-based elimination could not decide a last survivor. Fall back
    // to tracked ring kills, but only when one player has the sole top count.
    const ranked = [...participants].sort((a, b) => (Number(b.kills) || 0) - (Number(a.kills) || 0));
    if (ranked.length > 0 && (Number(ranked[0].kills) || 0) > 0) {
      const topKills = Number(ranked[0].kills) || 0;
      const secondKills = Number(ranked[1]?.kills) || 0;
      if (topKills > secondKills) return ranked[0].user_id;
    }
    return null;
  }
  if (active.event_type === 'vehicle_rally') {
    const finishers = participants
      .filter((entry) => Number(entry.state?.elapsedMs) > 0)
      .sort((a, b) => Number(a.state.elapsedMs) - Number(b.state.elapsedMs));
    return finishers[0]?.user_id ?? null;
  }
  return null;
}

export { eventChatTriggerProblems, reservedEventChatSystems };

/** Why a custom event cannot start. Empty means ready. */
export function customEventProblems(type, config) {
  const def = eventDef(type);
  if (!def || def.booth) return ['Not a custom field event.'];
  const problems = [];
  if (!config?.enabled) problems.push('This event is turned off.');
  if (type === 'node_houses') {
    if (!config?.center && eventHouses(config).length === 0) {
      problems.push('Add a Node House point with the Add Node House POS button.');
    }
  } else {
    for (const point of def.points) {
      if (!config?.[point.key]) problems.push(`Set the ${point.label} point with the Gather POS button.`);
    }
  }
  if (type === 'timed_modifiers' && (config?.options?.modifiers ?? []).length === 0) {
    problems.push('Add at least one custom modifier for Timed Modifier Event.');
  }
  if (type === 'wipe_eve' && parseWipeTimetable(config?.options?.timetable).length === 0) {
    problems.push('Add at least one timetable step, for example 10:event_airdrop.');
  }
  problems.push(...eventChatTriggerProblems(type, { ...config, guildId: config?.guildId ?? '' }));
  return problems;
}

export function eventConfigSummary(config, type) {
  const def = eventDef(type);
  if (!def) return '';
  if (def.booth) return 'Uses the Booth game settings.';
  const options = config.options ?? {};
  const lines = [
    `Prize: **${formatCoins(config.prize)}**`,
    `Length: **${config.durationMinutes} min**`,
    `Reach radius: **${config.radius} m**`,
  ];
  const interval = Number(options.intervalMinutes ?? options.repeatMinutes) || 0;
  const minPlayers = Number(options.minServerPlayers ?? options.minPlayers) || 0;
  if (interval > 0) lines.push(`Repeats: **every ${interval} min**`);
  if (minPlayers > 0) lines.push(`Needs: **${minPlayers}+ players online**`);
  if (interval > 0 || minPlayers > 0) lines.push(`Trigger mode: **${options.triggerMode ?? 'AND'}**`);
  if (interval <= 0 && minPlayers <= 0) lines.push('Trigger: **manual**');
  if (options.requiresLobby) {
    lines.push(
      `Lobby: **${options.lobbyDurationSeconds}s** · **${options.minParticipants}–${Number(options.maxParticipants) > 0 ? options.maxParticipants : '∞'}** players · retry **${options.cancelRetryMinutes} min** after cancel`,
    );
  }
  lines.push(`Quick Chat: join **${options.quickChatJoin}** · leave **${options.quickChatLeave}**`);
  lines.push(`Concurrent events: **${options.allowConcurrent ? 'allowed' : 'blocked'}**`);
  if (options.reactionsEnabled !== false) {
    lines.push(`Emotes: join ${options.joinEmoji} · leave ${options.leaveEmoji}`);
  }
  if (type === 'node_houses') {
    const houses = options.houses ?? [];
    lines.push(`Node Houses: **${houses.length}** saved · **${options.nodeCount}** nodes each`);
    lines.push(
      `Ore ratio: stone **${options.oreRatio?.stone ?? 0}%** / metal **${options.oreRatio?.metal ?? 0}%** / sulfur **${options.oreRatio?.sulfur ?? 0}%**`,
    );
    lines.push(`RF open/close: **${options.openRfFrequency || 0}/${options.closeRfFrequency || 0}** · warning **${options.warningMinutes} min**`);
  }
  if (type === 'gun_game') {
    lines.push(`Gun ladder: **${(options.gunLadder ?? []).map((tier) => tier.label ?? tier.weapon).join(' → ')}**`);
  }
  if (type === 'most_wanted') {
    lines.push(`Grid broadcast every **${options.broadcastMinutes} min**`);
  }
  if (type === 'shrinking_ring') {
    lines.push(`Ring shrink: **${options.shrinkStep} m** every **${options.shrinkIntervalMinutes} min** to **${options.minRadius} m** · radiation **${options.radiationDamage}**`);
  }
  if (type === 'timed_modifiers' || type === 'wipe_eve') {
    const mods = (options.modifiers ?? []).map((entry) => `${entry.item}:${entry.modifier}x${entry.scale}`);
    lines.push(`Modifiers: **${mods.length ? mods.join(', ') : 'none'}** · restored after event`);
  }
  if (type === 'hot_zone') {
    lines.push(`Hot zone points: **${eventHotZonePoints(config).length}** · rotates every **${options.rotateMinutes} min** · **${options.rewardPerKill}** coins per kill`);
  }
  if (type === 'treasure_hunt') {
    lines.push(`Treasure crate: **${options.crateShortname}** · hints every **${options.hintMinutes} min**`);
  }
  if (type === 'vehicle_rally') {
    lines.push(`Vehicle: **${options.vehicleShortname}** · checkpoints: **${eventRallyCheckpoints(config).length}**`);
  }
  if (type === 'wipe_eve') {
    lines.push(`Timetable: **${parseWipeTimetable(options.timetable).map((step) => `${step.minutes}m ${step.event}`).join(', ')}**`);
    lines.push(`Wipe schedule: **${options.followWipeSchedule ? 'follow next saved wipe time' : 'manual length'}**`);
  }
  for (const point of def.points) {
    const value = config[point.key];
    lines.push(
      `${point.label}: ${
        value ? `**(${round(value.x)}, ${round(value.y)}, ${round(value.z)})**` : '**not set**'
      }`,
    );
  }
  return lines.join(' · ');
}

/* ── Signups, participants and event state ────────────────────────────────── */

export function listEventSignups(guildId, type) {
  return getDb()
    .prepare('SELECT * FROM custom_event_signups WHERE guild_id = ? AND event_type = ? ORDER BY joined_at ASC')
    .all(String(guildId), String(type));
}

export function isSignedUp(guildId, type, userId) {
  return Boolean(
    getDb()
      .prepare('SELECT 1 AS found FROM custom_event_signups WHERE guild_id = ? AND event_type = ? AND user_id = ?')
      .get(String(guildId), String(type), String(userId)),
  );
}

function hydrateParticipant(row) {
  if (!row) return null;
  return {
    ...row,
    kills: Number(row.kills) || 0,
    level: Number(row.level) || 0,
    state: parseJson(row.state_json, {}),
  };
}

export function getCustomEvent(eventId) {
  const row = getDb().prepare('SELECT * FROM custom_events WHERE id = ?').get(String(eventId));
  return row ? { ...row, prize: Number(row.prize) || 0, state: parseJson(row.state_json, {}) } : null;
}

export function getCustomEventByMessageId(messageId) {
  const row = getDb().prepare('SELECT * FROM custom_events WHERE message_id = ? LIMIT 1').get(String(messageId));
  return row ? { ...row, prize: Number(row.prize) || 0, state: parseJson(row.state_json, {}) } : null;
}

export function customEventParticipants(eventId) {
  return getDb()
    .prepare('SELECT * FROM custom_event_participants WHERE event_id = ? ORDER BY joined_at ASC')
    .all(String(eventId))
    .map(hydrateParticipant);
}

export function getParticipant(eventId, userId) {
  return hydrateParticipant(
    getDb()
      .prepare('SELECT * FROM custom_event_participants WHERE event_id = ? AND user_id = ?')
      .get(String(eventId), String(userId)),
  );
}

const MAJOR_EVENT_TYPES = new Set([
  'gun_game',
  'bridge_building',
  'node_pyramid',
  'boss_madness',
  'fallout_nuke',
  'shrinking_ring',
  'timed_modifiers',
  'vehicle_rally',
  'wipe_eve',
]);

/** True for arena/major events that must not overlap another event. */
export function isMajorEvent(type, config = null) {
  return MAJOR_EVENT_TYPES.has(String(type ?? '')) || Boolean(config?.options?.requiresLobby);
}

function hydrateActiveEvent(row) {
  if (!row) return null;
  return {
    ...row,
    prize: Number(row.prize) || 0,
    state: parseJson(row.state_json, {}),
    participants: customEventParticipants(row.id),
  };
}

export function activeCustomEvent(guildId, type = null) {
  const row = type
    ? getDb()
        .prepare(
          "SELECT * FROM custom_events WHERE guild_id = ? AND event_type = ? AND status IN ('running', 'lobby_open') ORDER BY CASE status WHEN 'lobby_open' THEN 0 ELSE 1 END, started_at DESC LIMIT 1",
        )
        .get(String(guildId), String(type))
    : getDb()
        .prepare(
          "SELECT * FROM custom_events WHERE guild_id = ? AND status IN ('running', 'lobby_open') ORDER BY CASE status WHEN 'lobby_open' THEN 0 ELSE 1 END, started_at DESC LIMIT 1",
        )
        .get(String(guildId));
  return hydrateActiveEvent(row);
}

/** Every active event in a guild, lobby first and then newest start first. */
export function activeCustomEvents(guildId) {
  return getDb()
    .prepare(
      "SELECT * FROM custom_events WHERE guild_id = ? AND status IN ('running', 'lobby_open') ORDER BY CASE status WHEN 'lobby_open' THEN 0 ELSE 1 END, started_at DESC",
    )
    .all(String(guildId))
    .map(hydrateActiveEvent);
}

/**
 * Why a new event cannot start beside the active events, or null when it can.
 * A major event or an open lobby never overlaps any other event. A non-major
 * event can overlap only when it has allowConcurrent on.
 */
function otherEventBlockProblem(guildId, type, config, actives) {
  if (actives.length === 0) return null;
  const label = eventDef(type)?.label ?? 'This event';
  if (isMajorEvent(type, config)) {
    return `**${label}** is a major event and cannot overlap another active event.`;
  }
  const other = actives[0];
  const otherLabel = eventDef(other.event_type)?.label ?? 'Another event';
  const status = other.status === 'lobby_open' ? 'has an open lobby' : 'is already running';
  if (!config?.options?.allowConcurrent) {
    return `**${otherLabel}** ${status}. End it before you start another event, or turn on Allow concurrent.`;
  }
  const candidateJoin = chatTriggerKey(config?.options?.quickChatJoin);
  const candidateLeave = chatTriggerKey(config?.options?.quickChatLeave);
  for (const active of actives) {
    const activeLabel = eventDef(active.event_type)?.label ?? 'Another event';
    if (active.status === 'lobby_open') {
      return `**${activeLabel}** has an open lobby. Wait for it to end or cancel it first.`;
    }
    const activeConfig = getCustomEventConfig(guildId, active.event_type);
    if (isMajorEvent(active.event_type, activeConfig)) {
      return `**${activeLabel}** is a major event and cannot overlap another event.`;
    }
    const activeJoin = chatTriggerKey(activeConfig?.options?.quickChatJoin);
    const activeLeave = chatTriggerKey(activeConfig?.options?.quickChatLeave);
    for (const own of [candidateJoin, candidateLeave]) {
      if (own && (own === activeJoin || own === activeLeave)) {
        return `Quick Chat trigger "${own}" is also used by active event **${activeLabel}**. Change one event's Quick Chat phrase before running both.`;
      }
    }
  }
  return null;
}

export function eventStartBlockProblem(guildId, type, config = getCustomEventConfig(guildId, type)) {
  const actives = activeCustomEvents(guildId);
  if (actives.length === 0) return null;
  const label = eventDef(type)?.label ?? 'This event';
  const same = actives.find((entry) => entry.event_type === type);
  if (same) {
    const sameLabel = eventDef(same.event_type)?.label ?? label;
    const status = same.status === 'lobby_open' ? 'already has an open lobby' : 'is already running';
    return `**${sameLabel}** ${status}. End it before you start another event.`;
  }
  return otherEventBlockProblem(guildId, type, config, actives);
}

function withParticipants(event) {
  if (!event) return null;
  return { ...event, prize: Number(event.prize) || 0, participants: customEventParticipants(event.id) };
}

export function saveEventState(eventId, patch) {
  const event = getCustomEvent(eventId);
  if (!event) return {};
  const next = { ...event.state, ...patch };
  getDb().prepare('UPDATE custom_events SET state_json = ? WHERE id = ?').run(JSON.stringify(next), String(eventId));
  return next;
}

function updateParticipantProgress(eventId, userId, { level, kills, state }) {
  const current = getParticipant(eventId, userId);
  const nextState = { ...(current?.state ?? {}), ...(state ?? {}) };
  getDb()
    .prepare('UPDATE custom_event_participants SET level = ?, kills = ?, state_json = ? WHERE event_id = ? AND user_id = ?')
    .run(
      Math.max(0, Math.trunc(Number(level ?? current?.level ?? 0))),
      Math.max(0, Math.trunc(Number(kills ?? (current?.kills ?? 0) + 1))),
      JSON.stringify(nextState),
      String(eventId),
      String(userId),
    );
  return getParticipant(eventId, userId);
}

export function joinCustomEvent({ guildId, type, userId, now = Date.now() }) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  if (!userId) throw new ValidationError('You need a Discord account to join.');
  if (!def.booth) {
    const config = getCustomEventConfig(guildId, type);
    if (!config.enabled) throw new ValidationError(`${def.label} is turned off on this server.`);
  }
  const config = def.booth ? null : getCustomEventConfig(guildId, type);
  const active = def.booth ? null : activeCustomEvent(guildId, type);
  const others = def.booth ? [] : activeCustomEvents(guildId).filter((entry) => entry.event_type !== type);
  if (others.length > 0) {
    const blocked = otherEventBlockProblem(guildId, type, config, others);
    if (blocked) throw new ValidationError(blocked);
  }
  const maxPlayers = Number(config?.options?.maxPlayers) || 0;
  if (active) {
    if (maxPlayers > 0 && active.participants.length >= maxPlayers && !isParticipant(active.id, userId)) {
      throw new ValidationError(`${def.label} is full (${maxPlayers} players).`);
    }
    getDb()
      .prepare('INSERT OR IGNORE INTO custom_event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)')
      .run(active.id, String(userId), Number(now));
    return { joined: true, active: true, event: active };
  }
  if (maxPlayers > 0 && listEventSignups(guildId, type).length >= maxPlayers && !isSignedUp(guildId, type, userId)) {
    throw new ValidationError(`${def.label} is full (${maxPlayers} players).`);
  }
  getDb()
    .prepare('INSERT OR IGNORE INTO custom_event_signups (guild_id, event_type, user_id, joined_at) VALUES (?, ?, ?, ?)')
    .run(String(guildId), String(type), String(userId), Number(now));
  return { joined: true, active: false, event: null };
}

export function leaveCustomEvent({ guildId, type, userId }) {
  const active = activeCustomEvent(guildId, type);
  let removed = 0;
  if (active?.event_type === type) {
    removed += Number(
      getDb()
        .prepare('DELETE FROM custom_event_participants WHERE event_id = ? AND user_id = ?')
        .run(active.id, String(userId)).changes ?? 0,
    );
  } else {
    removed += Number(
      getDb()
        .prepare('DELETE FROM custom_event_signups WHERE guild_id = ? AND event_type = ? AND user_id = ?')
        .run(String(guildId), String(type), String(userId)).changes ?? 0,
    );
  }
  return removed > 0;
}

export function isParticipant(eventId, userId) {
  return Boolean(
    getDb()
      .prepare('SELECT 1 AS found FROM custom_event_participants WHERE event_id = ? AND user_id = ?')
      .get(String(eventId), String(userId)),
  );
}

/* ── Command builders ─────────────────────────────────────────────────────── */

function spawnAllowed(shortname) {
  return ALLOWED_EVENT_ENTITIES.includes(String(shortname ?? ''));
}

function spawnCommand(commands, shortname, x, y, z) {
  if (!spawnAllowed(shortname)) {
    log.warn(`Refusing to spawn non-RCE event entity: ${shortname}`);
    return;
  }
  commands.push(buildEntitySpawnCommand({ shortname, x: Number(x), y: Number(y), z: Number(z) }));
}

function ringPosition(center, index, count, radius, heightOffset = 0) {
  const angle = (Math.PI * 2 * index) / Math.max(1, count);
  return {
    x: Number(center.x) + Math.cos(angle) * radius,
    y: Number(center.y) + heightOffset,
    z: Number(center.z) + Math.sin(angle) * radius,
  };
}

export function buildNodePyramidCommands({
  center,
  layers = DEFAULT_NODE_LAYERS,
  spacing = DEFAULT_NODE_SPACING,
  shortnames = ['stone-ore', 'metal-ore', 'sulfur-ore'],
} = {}) {
  if (!center) return [];
  const depth = Math.max(1, Math.min(5, Math.trunc(Number(layers) || DEFAULT_NODE_LAYERS)));
  const gap = Math.max(1, Math.min(12, Number(spacing) || DEFAULT_NODE_SPACING));
  const names = (Array.isArray(shortnames) && shortnames.length > 0 ? shortnames : ['stone-ore']).filter(spawnAllowed);
  const commands = [];
  for (let layer = 0; layer < depth; layer += 1) {
    const count = depth - layer;
    const offset = ((count - 1) * gap) / 2;
    for (let ix = 0; ix < count; ix += 1) {
      for (let iz = 0; iz < count; iz += 1) {
        const shortname = names[(layer + ix + iz) % names.length];
        spawnCommand(
          commands,
          shortname,
          Number(center.x) - offset + ix * gap,
          Number(center.y) + layer * NODE_LAYER_HEIGHT,
          Number(center.z) - offset + iz * gap,
        );
      }
    }
  }
  return commands;
}

function orePick(ratio, index, count) {
  const weights = ORE_ENTRIES.map(([key]) => Math.max(0, Number(ratio?.[key]) || 0));
  const total = weights.reduce((sum, value) => sum + value, 0);
  if (total <= 0) return ORE_ENTRIES[index % ORE_ENTRIES.length][1];
  const target = ((index + 0.5) / Math.max(1, count)) * total;
  let cumulative = 0;
  for (let i = 0; i < weights.length; i += 1) {
    cumulative += weights[i];
    if (target <= cumulative) return ORE_ENTRIES[i][1];
  }
  return ORE_ENTRIES[ORE_ENTRIES.length - 1][1];
}

/** Builds ore spawns for every saved Node House using the configured ratio. */
export function buildNodeHouseCommands({
  houses = [],
  oreRatio = DEFAULT_ORE_RATIO,
  nodeCount = 6,
  spacing = 2,
  maxNodes = MAX_NODE_COMMANDS,
} = {}) {
  const commands = [];
  const perHouse = Math.max(1, Math.min(30, Math.trunc(Number(nodeCount) || 6)));
  const gap = Math.max(1, Math.min(20, Number(spacing) || 2));
  const cols = Math.ceil(Math.sqrt(perHouse));
  const offset = ((cols - 1) * gap) / 2;
  for (const house of Array.isArray(houses) ? houses : []) {
    if (!house || !Number.isFinite(Number(house.x)) || !Number.isFinite(Number(house.z))) continue;
    for (let i = 0; i < perHouse; i += 1) {
      if (commands.length >= maxNodes) return commands;
      const shortname = orePick(oreRatio, i, perHouse);
      const col = i % cols;
      const rowIndex = Math.floor(i / cols);
      spawnCommand(
        commands,
        shortname,
        Number(house.x) - offset + col * gap,
        Number(house.y),
        Number(house.z) - offset + rowIndex * gap,
      );
    }
  }
  return commands;
}

export function buildEventSpawnCommands(type, config, meta = {}) {
  const options = config?.options ?? {};
  const center = config?.center;
  if (type === 'node_pyramid') {
    return buildNodePyramidCommands({
      center,
      layers: options.layers ?? DEFAULT_NODE_LAYERS,
      spacing: options.spacing ?? DEFAULT_NODE_SPACING,
      shortnames: options.shortnames,
    });
  }
  if (type === 'node_houses') {
    return buildNodeHouseCommands({
      houses: eventHouses(config),
      oreRatio: options.oreRatio ?? DEFAULT_ORE_RATIO,
      nodeCount: options.nodeCount ?? 6,
      spacing: options.spacing ?? 2,
    });
  }
  if (type === 'alpha_pack' && center) {
    const commands = [];
    spawnCommand(commands, options.crateShortname ?? 'codelockedhackablecrate', center.x, center.y + 1, center.z);
    const radius = Number(options.spawnRadius) || 8;
    const bears = Math.max(0, Math.trunc(Number(options.bears) || 0));
    const wolves = Math.max(0, Math.trunc(Number(options.wolves) || 0));
    for (let i = 0; i < bears; i += 1) {
      const p = ringPosition(center, i, bears, radius);
      spawnCommand(commands, 'bear', p.x, p.y, p.z);
    }
    for (let i = 0; i < wolves; i += 1) {
      const p = ringPosition(center, i, wolves, radius, 0);
      spawnCommand(commands, 'wolf', p.x, p.y, p.z);
    }
    return commands;
  }
  if (type === 'shark_infestation' && center) {
    const commands = [];
    spawnCommand(commands, options.crateShortname ?? 'codelockedhackablecrate', center.x, center.y, center.z);
    const sharks = Math.max(1, Math.trunc(Number(options.sharks) || 8));
    const radius = Number(options.spawnRadius) || 12;
    for (let i = 0; i < sharks; i += 1) {
      const p = ringPosition(center, i, sharks, radius);
      spawnCommand(commands, 'simpleshark', p.x, p.y, p.z);
    }
    return commands;
  }
  if (type === 'boss_madness' && center) {
    const commands = [];
    const count = Math.max(1, Math.min(5, Math.trunc(Number(options.bossCount) || 2)));
    const radius = Number(options.spawnRadius) || 12;
    for (let i = 0; i < count; i += 1) {
      const p = ringPosition(center, i, count, radius);
      let shortname = options.bossType === 'patrolhelicopter' ? 'patrolhelicopter' : 'bradleyapc';
      if (options.bossType === 'mixed') shortname = i % 2 === 0 ? 'bradleyapc' : 'patrolhelicopter';
      if (options.includeHelicopter && i === 0) shortname = 'patrolhelicopter';
      spawnCommand(commands, shortname, p.x, p.y + (shortname === 'patrolhelicopter' ? 45 : 1), p.z);
    }
    return commands;
  }
  if (type === 'docked_cargo' && center) {
    const commands = [];
    spawnCommand(commands, options.cargoShortname ?? 'cargoshipdynamic2', center.x, center.y, center.z);
    return commands;
  }
  if (type === 'fallout_nuke' && center) {
    const commands = [];
    spawnCommand(commands, options.crateShortname ?? 'codelockedhackablecrate', center.x, center.y + 1, center.z);
    const drops = Math.max(0, Math.trunc(Number(options.supplyDrops) || 0));
    for (let i = 0; i < drops; i += 1) {
      const p = ringPosition(center, i, Math.max(1, drops), 6);
      spawnCommand(commands, 'supply_drop', p.x, p.y + 2, p.z);
    }
    return commands;
  }
  if (type === 'treasure_hunt') {
    const point = meta.treasurePoint ?? center;
    if (!point) return [];
    const commands = [];
    spawnCommand(commands, options.crateShortname ?? 'codelockedhackablecrate', point.x, point.y + 1, point.z);
    return commands;
  }
  if (type === 'vehicle_rally' && config?.start) {
    const commands = [];
    const count = Math.max(1, Math.min(20, Math.trunc(Number(meta.participantCount) || 1)));
    const radius = Math.max(2, Math.min(20, Number(meta.spawnRadius) || 5));
    const vehicle = options.vehicleShortname ?? 'minicopter.entity';
    for (let i = 0; i < count; i += 1) {
      const p = ringPosition(config.start, i, count, radius);
      spawnCommand(commands, vehicle, p.x, p.y + 1, p.z);
    }
    return commands;
  }
  return [];
}

function rfCommand(frequency) {
  const value = Math.trunc(Number(frequency) || 0);
  if (value <= 0) return null;
  return `rf.broadcast ${value}`;
}

export function buildEventSetupCommands(type, config) {
  const options = config?.options ?? {};
  const commands = [];
  if (type === 'node_houses' || type === 'gun_game') {
    const open = rfCommand(options.openRfFrequency);
    if (open) commands.push(open);
  }
  return commands;
}

export function buildEventCleanupCommands(type, config) {
  const options = config?.options ?? {};
  const commands = [];
  if (type === 'node_houses' || type === 'gun_game') {
    const close = rfCommand(options.closeRfFrequency);
    if (close) commands.push(close);
  }
  return commands;
}

function sanitizeGamertag(value) {
  return String(value ?? '')
    .replaceAll('"', '')
    .replaceAll(/[\r\n]/g, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}

function fillUserCommand(template, { user, shortname = '', quantity = 1 }) {
  const player = sanitizeGamertag(user);
  return String(template)
    .replaceAll('{user}', player)
    .replaceAll('{player}', player)
    .replaceAll('{shortname}', String(shortname).replaceAll('"', ''))
    .replaceAll('{quantity}', String(Math.max(1, Math.trunc(Number(quantity) || 1))))
    .trim();
}

export function buildGunGameLoadoutCommands({ gamertag, tier, options = {} }) {
  if (!tier?.weapon) return [];
  const commands = [];
  const clearTemplate = options.clearCommand ?? EVENT_TYPE_DEFAULTS.gun_game.clearCommand;
  const clear = fillUserCommand(clearTemplate, { user: gamertag });
  if (clear) commands.push(clear);
  const giveTemplate = options.giveCommand ?? EVENT_TYPE_DEFAULTS.gun_game.giveCommand;
  const give = fillUserCommand(giveTemplate, { user: gamertag, shortname: tier.weapon, quantity: 1 });
  if (give) commands.push(give);
  if (tier.ammo && Number(tier.ammoQuantity) > 0) {
    const ammoTemplate = options.giveAmmoCommand ?? EVENT_TYPE_DEFAULTS.gun_game.giveAmmoCommand;
    const ammo = fillUserCommand(ammoTemplate, {
      user: gamertag,
      shortname: tier.ammo,
      quantity: tier.ammoQuantity,
    });
    if (ammo) commands.push(ammo);
  }
  return commands;
}

export function eventStartPoint(type, config) {
  if (type === 'bridge_building' || type === 'vehicle_rally') return config.start;
  if (type === 'most_wanted' || type === 'timed_modifiers' || type === 'wipe_eve' || type === 'treasure_hunt') return null;
  if (type === 'node_houses') return config.center ?? eventHouses(config)[0] ?? null;
  return config.center;
}

/* ── Discord/event messages ───────────────────────────────────────────────── */

export function preferredChannelId(guildId, config) {
  const settings = getGuildSettings(guildId);
  return (
    config?.channelId ||
    settings.events?.eventChannelId ||
    settings.events?.autoChannelId ||
    settings.channels?.broadcasts ||
    null
  );
}

async function fetchChannel(client, channelId) {
  if (!channelId) return null;
  const targetClient = client ?? runtime.client;
  const channel = await targetClient?.channels?.fetch?.(String(channelId)).catch(() => null);
  return channel?.isTextBased?.() ? channel : null;
}

export async function sendChannel(client, channelId, payload) {
  const channel = await fetchChannel(client, channelId);
  if (!channel) return false;
  await channel.send({ ...payload, allowedMentions: { parse: [] } }).catch(() => null);
  return true;
}

export function renderEventText(template, values = {}) {
  let text = String(template ?? '');
  for (const [key, value] of Object.entries(values)) {
    text = text.replaceAll(`{${key}}`, String(value ?? ''));
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, 300);
}

export function eventMessageValues({ def, config, event, player = '', count = 0, extra = {} }) {
  const options = config?.options ?? {};
  return {
    event: def?.label ?? 'Event',
    player,
    count,
    max: Number(options.maxPlayers) > 0 ? Number(options.maxPlayers) : '∞',
    joinTrigger: options.quickChatJoin ?? EVENT_OPTION_DEFAULTS.quickChatJoin,
    leaveTrigger: options.quickChatLeave ?? EVENT_OPTION_DEFAULTS.quickChatLeave,
    prize: formatCoins(event?.prize ?? config?.prize ?? 0),
    ...extra,
  };
}

function teleportPoint(point) {
  return { x: Number(point.x), y: Number(point.y) + STAND_OFFSET, z: Number(point.z) };
}

async function runCommands(connection, commands, { countSpawns = false } = {}) {
  let executed = 0;
  let spawned = 0;
  let failed = 0;
  if (!connection?.request) return { executed, spawned, failed: commands?.length ? commands.length : 0 };
  for (const command of commands) {
    try {
      // RCE does not answer some commands (RF broadcasts, chat, inventory clear).
      // Send those without waiting for a reply; the 200ms queue still spaces them.
      if (/^(?:rf\.broadcast|say|global\.say|inventory\.clear)\b/i.test(String(command)) && typeof connection.send === 'function') {
        await connection.send(command);
        executed += 1;
        continue;
      }
      const reply = await connection.request(command, 5000);
      const replyText = String(reply ?? '');
      // A delete that reports the zone is already gone is a successful restore.
      if (/^zones\.deletecustomzone\b/i.test(String(command)) && /could not find|not found/i.test(replyText)) {
        executed += 1;
        continue;
      }
      const refused = /not found|unknown|invalid|error|could not|couldn't|refused/i.test(replyText);
      if (!refused) {
        executed += 1;
        if (countSpawns) spawned += 1;
      } else {
        failed += 1;
      }
    } catch (error) {
      failed += 1;
      log.warn(`Event command failed (${command}): ${error.message}`);
    }
  }
  return { executed, spawned, failed };
}

async function teleportParticipants({ guildId, connection, participants, point }) {
  if (!point) return 0;
  let moved = 0;
  for (const participant of participants) {
    const link = getLink(guildId, participant.user_id);
    if (!link?.gamertag) continue;
    try {
      await connection.request(buildTeleportCommand({ gamertag: link.gamertag, ...teleportPoint(point) }), 8000);
      moved += 1;
    } catch (error) {
      log.warn(`Event teleport failed for ${link.gamertag}: ${error.message}`);
    }
  }
  return moved;
}

function buildEventCardPayload({ def, event, config, teleported = 0, spawned = 0, notice = null }) {
  const participants = event.participants ?? customEventParticipants(event.id);
  const options = config?.options ?? eventDef(event.event_type)?.options ?? {};
  const lobby = event.status === 'lobby_open';
  const cancelled = event.status === 'cancelled';
  const running = event.status === 'running' || lobby;
  const max = Number(options.maxParticipants ?? options.maxPlayers) || 0;
  const min = Math.max(1, Number(options.minParticipants) || 1);
  const lines = [def.description];
  if (notice) lines.push(notice);
  if (lobby) {
    lines.push(`Lobby closes ${relativeTimestamp(event.ends_at, 'R')} · Prize: **${formatCoins(event.prize)}**`);
    lines.push(`**${participants.length}/${max > 0 ? max : '∞'} Joined — Min ${min} Required**`);
  } else if (cancelled) {
    const finalCount = Number(event.state?.finalCount ?? participants.length) || 0;
    lines.push(
      `**Cancelled — not enough players joined (${finalCount}/${min})** · Retry in **${Number(options.cancelRetryMinutes) || 0} min**`,
    );
  } else {
    lines.push(
      running
        ? `Ends ${relativeTimestamp(event.ends_at, 'R')} · Prize: **${formatCoins(event.prize)}**`
        : `**Ended**${event.winner_id ? ` · Winner: <@${event.winner_id}>` : ''}`,
    );
    if (event.state?.lobbyOutcome === 'started') lines.push('Lobby closed — the match started.');
  }
  if (running) {
    lines.push(
      `Join: Quick Chat **${options.quickChatJoin ?? EVENT_OPTION_DEFAULTS.quickChatJoin}**, global chat **join**, or the button below. Leave: **${options.quickChatLeave ?? EVENT_OPTION_DEFAULTS.quickChatLeave}** / **leave**.`,
    );
    if (options.reactionsEnabled !== false) {
      lines.push(`React ${options.joinEmoji ?? '✅'} to join or ${options.leaveEmoji ?? '❌'} to leave.`);
    }
  }
  if (event.event_type === 'node_pyramid' || event.event_type === 'node_houses') {
    lines.push(`Spawned **${spawned}** resource node(s).`);
  }
  if (teleported > 0) lines.push(`Teleported **${teleported}** joined player(s).`);
  if (event.event_type === 'gun_game' && running) {
    lines.push(`Ladder: **${(options.gunLadder ?? []).map((tier) => tier.label ?? tier.weapon).join(' → ')}**`);
  }
  if (event.event_type === 'most_wanted' && event.state?.targetGamertag) {
    lines.push(`Target: **${event.state.targetGamertag}** · grid broadcast every **${options.broadcastMinutes ?? 2} min**`);
  }
  if (!cancelled) {
    lines.push(
      `Players (${participants.length}${max > 0 ? `/${max}` : ''}): ${
        participants.length ? participants.map((p) => `<@${p.user_id}>`).join(', ') : 'none yet'
      }`,
    );
  }

  const embed = buildEmbed({
    title: `${def.emoji} ${def.label} ${lobby ? 'lobby open' : running ? 'started' : cancelled ? 'cancelled' : 'ended'}`,
    color: lobby ? COLORS.warning ?? COLORS.info : running ? COLORS.success : cancelled ? COLORS.danger ?? COLORS.neutral : COLORS.neutral,
    description: lines.join('\n').slice(0, 4000),
    footer: 'AstroBot · custom event',
  });

  const components = running
    ? [
        row(
          button({
            id: customId('eventpost', 'join', event.id),
            label: 'Join Event',
            emoji: icon('check'),
            style: ButtonStyle.Success,
          }),
          button({
            id: customId('eventpost', 'leave', event.id),
            label: 'Leave Event',
            emoji: icon('close'),
            style: ButtonStyle.Secondary,
          }),
        ),
      ]
    : [];
  return { embeds: [embed], components };
}

export async function postEventCard({ client = null, guildId, eventId, def = null, event = null, config = null, notice = null }) {
  const row = event?.id ? event : getCustomEvent(eventId);
  if (!row) return null;
  const type = row.event_type;
  const defValue = def ?? eventDef(type);
  if (!defValue) return null;
  const configValue = config ?? getCustomEventConfig(guildId ?? row.guild_id, type);
  const active =
    row.status === 'running' || row.status === 'lobby_open'
      ? { ...row, prize: Number(row.prize) || 0, participants: customEventParticipants(row.id) }
      : { ...row, participants: customEventParticipants(row.id) };
  const channelId = active.channel_id ?? preferredChannelId(guildId ?? row.guild_id, configValue);
  const channel = await fetchChannel(client, channelId);
  if (!channel) return null;
  const payload = buildEventCardPayload({ def: defValue, event: active, config: configValue, notice });
  if (active.message_id) {
    try {
      const existing = await channel.messages.fetch(active.message_id);
      await existing.edit(payload);
      return active.message_id;
    } catch {
      // Deleted message or missing permission: post a fresh card below.
    }
  }
  const message = await channel
    .send({ ...payload, allowedMentions: { parse: [] } })
    .catch((error) => {
      log.warn(`Event card failed for ${guildId ?? row.guild_id}: ${error.message}`);
      return null;
    });
  if (!message) return null;
  getDb().prepare('UPDATE custom_events SET message_id = ? WHERE id = ?').run(String(message.id), String(active.id));
  if ((active.status === 'running' || active.status === 'lobby_open') && configValue.options?.reactionsEnabled !== false) {
    const joinEmoji = configValue.options?.joinEmoji || EVENT_OPTION_DEFAULTS.joinEmoji;
    const leaveEmoji = configValue.options?.leaveEmoji || EVENT_OPTION_DEFAULTS.leaveEmoji;
    if (joinEmoji) await message.react(joinEmoji).catch(() => null);
    if (leaveEmoji && leaveEmoji !== joinEmoji) await message.react(leaveEmoji).catch(() => null);
  }
  return message.id;
}

async function announceStart({ guildId, client, channelId, def, event, teleported, spawned, config }) {
  await postEventCard({ client, guildId, eventId: event.id, def, event, config });
  const lines = [
    def.description,
    `Prize: **${formatCoins(event.prize)}** · Ends ${relativeTimestamp(event.ends_at, 'R')}.`,
  ];
  if (event.event_type === 'bridge_building') {
    lines.push('Build your way to the finish point, then press **I Finished** in `/events`.');
  }
  if (event.event_type === 'node_pyramid' || event.event_type === 'node_houses') {
    lines.push(`Spawned **${spawned}** resource nodes.`);
  }
  if (teleported > 0) lines.push(`Teleported **${teleported}** joined player(s).`);
  // Keep a fallback channel notice for guilds that deleted the card post.
  if (!channelId) return;
  log.debug(`Event ${def.label} started in ${guildId} (${event.id}).`);
}

/* ── Start / finish ───────────────────────────────────────────────────────── */

async function startBoothEvent({ guildId, connection, scheduled = false, now }) {
  const round = await startTheBoothRound({ guildId, connection, scheduled, now });
  return {
    event: {
      event_type: 'booth',
      status: 'running',
      ends_at: round.endsAt,
      participants: [],
    },
    boothRound: round,
    spawned: 0,
    teleported: 0,
  };
}

function onlineLinkedCandidates(guildId, rconManager) {
  const names = new Set(rconManager?.onlinePlayers?.(guildId) ?? []);
  const candidates = [];
  for (const name of names) {
    const link = getLinkByGamertag(guildId, name);
    if (link?.user_id && link?.gamertag && !candidates.some((c) => c.userId === String(link.user_id))) {
      candidates.push({ userId: String(link.user_id), gamertag: link.gamertag });
    }
  }
  return candidates;
}

function selectMostWantedTarget({ guildId, rconManager, signups = [] }) {
  let candidates = onlineLinkedCandidates(guildId, rconManager);
  if (candidates.length === 0) {
    for (const signup of signups) {
      const link = getLink(guildId, signup.user_id);
      if (link?.gamertag && !candidates.some((c) => c.userId === String(signup.user_id))) {
        candidates.push({ userId: String(signup.user_id), gamertag: link.gamertag });
      }
    }
  }
  if (candidates.length === 0) return null;
  return candidates[Math.floor(Math.random() * candidates.length)];
}

function buildMostWantedKitCommands({ target, config }) {
  if (!target?.gamertag) return [];
  const options = config.options ?? {};
  const commands = [];
  if (options.kitName) {
    commands.push(buildKitCommand({ kitName: options.kitName, gamertag: target.gamertag }));
  } else {
    for (const item of options.items ?? []) {
      try {
        commands.push(
          buildItemCommand({
            gamertag: target.gamertag,
            shortname: item.shortname,
            quantity: item.quantity ?? 1,
            template: options.giveCommand,
          }),
        );
      } catch (error) {
        log.warn(`Most Wanted kit item failed: ${error.message}`);
      }
    }
  }
  return commands;
}

function eventAdminScopeError(scope, source = 'Event RCON') {
  const { kind, target, caseNote } = adminScopeBlockSummary(scope);
  const error = new ValidationError(
    `Admin Scope blocked ${source}: unauthorized restricted ${kind} (${target}).${caseNote} No event commands were sent.`,
  );
  error.adminScopeBlocked = true;
  return error;
}

/** Delivery-relevant event config values. A change revokes the start-time actor approval. */
function eventDeliveryFingerprint(type, config) {
  const options = config?.options ?? {};
  if (type === 'gun_game') {
    return JSON.stringify({
      ladder: (options.gunLadder ?? []).map((tier) => [
        tier.weapon ?? '',
        tier.ammo ?? '',
        Math.max(0, Math.trunc(Number(tier.ammoQuantity) || 0)),
      ]),
      clearCommand: options.clearCommand ?? '',
      giveCommand: options.giveCommand ?? '',
      giveAmmoCommand: options.giveAmmoCommand ?? '',
    });
  }
  if (type === 'most_wanted') {
    return JSON.stringify({
      kitName: options.kitName ?? '',
      items: (options.items ?? []).map((item) => [item.shortname ?? '', Math.max(1, Math.trunc(Number(item.quantity) || 1))]),
      giveCommand: options.giveCommand ?? '',
    });
  }
  return '';
}

function eventDeliveryActor({ active, type, config }) {
  if (!active) return null;
  if (active.state?.deliveryFingerprint !== eventDeliveryFingerprint(type, config)) return null;
  return active.started_by ?? null;
}

async function guardEventDeliveryCommands({
  guildId,
  connection = null,
  commands = [],
  actorId = null,
  client = null,
  source = 'Event RCON',
  now = Date.now(),
}) {
  if (!guildId || !Array.isArray(commands) || commands.length === 0) {
    return { blocked: false, skipped: true };
  }
  return interceptRconAdminScope({
    guildId,
    connection,
    commands,
    actorId,
    client: client ?? runtime.client ?? null,
    source,
    blockAllNonOwner: true,
    now,
  });
}

async function snapshotModifiersForStart({ connection, type, def }) {
  if (!connection?.request) throw new ValidationError('The Rust server is not connected right now.');
  let reply;
  try {
    reply = await connection.request('modifiers.listallmodifiers', 5000);
  } catch (error) {
    throw new ValidationError(`Could not snapshot existing modifiers: ${error.message}`);
  }
  const parsed = parseModifierList(reply);
  if (!parsed.ok) {
    throw new ValidationError(
      `Could not read existing server modifiers for ${def.label}. Clear or fix modifiers before you start so the event can restore them safely.`,
    );
  }
  return parsed.modifiers;
}

async function sendEventDeliveryCommands({
  guildId,
  connection,
  commands,
  actorId = null,
  client = null,
  source = 'Event RCON',
  now = Date.now(),
  blockMode = 'throw',
}) {
  if (!commands?.length) return { executed: 0, spawned: 0, blocked: false };
  const scope = await guardEventDeliveryCommands({
    guildId,
    connection,
    commands,
    actorId,
    client,
    source,
    now,
  });
  if (scope?.blocked) {
    log.warn(`Admin Scope blocked ${source}${scope.caseId ? ` (case ${scope.caseId})` : ''}.`);
    if (blockMode === 'throw') throw eventAdminScopeError(scope, source);
    return { executed: 0, spawned: 0, blocked: true, scope };
  }
  return runCommands(connection, commands);
}

async function grantMostWantedKit({
  guildId,
  target,
  config,
  connection,
  actorId = null,
  client = null,
  source = 'Event RCON: Most Wanted',
}) {
  if (!connection?.request || !target?.gamertag) return 0;
  const commands = buildMostWantedKitCommands({ target, config });
  if (commands.length === 0) return 0;
  const result = await sendEventDeliveryCommands({
    guildId,
    connection,
    commands,
    actorId,
    client,
    source,
    blockMode: 'warn',
  });
  return result.executed;
}

function mostWantedGrid(guildId, targetGamertag, fallback = null) {
  const pos = targetGamertag ? trackedPosition(guildId, targetGamertag) : null;
  if (pos && Number.isFinite(Number(pos.x)) && Number.isFinite(Number(pos.z))) {
    return pos.grid ?? gridRef(pos.x, pos.z);
  }
  if (fallback && Number.isFinite(Number(fallback.x)) && Number.isFinite(Number(fallback.z))) {
    return gridRef(fallback.x, fallback.z);
  }
  return 'Unknown';
}

async function broadcastMostWanted({ guildId, active, config, client = null, connection = null, now = Date.now() }) {
  const def = eventDef('most_wanted');
  const options = config.options ?? {};
  const target = active.state?.targetGamertag ?? 'Unknown';
  const grid = mostWantedGrid(guildId, target, config.center);
  const template = options.broadcastMessage ?? EVENT_TYPE_DEFAULTS.most_wanted.broadcastMessage;
  const gameLine = renderEventText(template, {
    player: target,
    grid,
    prize: formatCoins(active.prize),
    event: def?.label ?? 'Most Wanted',
  });
  if (connection) sendGameSay(connection, gameLine);
  const channelId = active.channel_id ?? preferredChannelId(guildId, config);
  await sendChannel(client, channelId, {
    embeds: [
      buildEmbed({
        title: '🎯 Most Wanted',
        color: COLORS.warning,
        description: `<@${active.state?.targetUserId ?? '0'}> is at grid **${grid}**. Eliminate them for **${formatCoins(active.prize)}** or let them survive ${relativeTimestamp(active.ends_at, 'R')}.`,
        footer: 'AstroBot · custom event',
      }),
    ],
  });
  saveEventState(active.id, { lastBroadcastAt: now });
}

export async function startCustomEvent({
  guildId,
  type,
  actorId = null,
  now = Date.now(),
  connection = null,
  client = null,
  rconManager = null,
  source = 'manual',
} = {}) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  const conn = connection ?? rconManager?.connectionFor?.(guildId) ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) throw new ValidationError('The Rust server is not connected right now.');

  if (def.booth) return startBoothEvent({ guildId, connection: conn, now });

  const config = getCustomEventConfig(guildId, type);
  const blocked = eventStartBlockProblem(guildId, type, config);
  if (blocked) throw new ValidationError(blocked);

  const problems = customEventProblems(type, config);
  if (problems.length > 0) throw new ValidationError(problems[0]);

  const signups = listEventSignups(guildId, type);
  let mostWantedTarget = null;
  if (type === 'most_wanted') {
    mostWantedTarget = selectMostWantedTarget({ guildId, rconManager: rconManager ?? runtime.rconManager, signups });
    if (!mostWantedTarget) {
      throw new ValidationError('Most Wanted needs one linked player online or signed up first.');
    }
  }

  const plannedDeliveryCommands = [];
  if (type === 'gun_game') {
    const sampleTag = signups.map((signup) => getLink(guildId, signup.user_id)?.gamertag).find(Boolean) ?? 'event-player';
    for (const tier of config.options.gunLadder ?? []) {
      plannedDeliveryCommands.push(
        ...buildGunGameLoadoutCommands({ gamertag: sampleTag, tier, options: config.options }),
      );
    }
  }
  if (type === 'most_wanted' && mostWantedTarget) {
    plannedDeliveryCommands.push(...buildMostWantedKitCommands({ target: mostWantedTarget, config }));
  }
  if (plannedDeliveryCommands.length > 0) {
    const scope = await guardEventDeliveryCommands({
      guildId,
      connection: conn,
      commands: plannedDeliveryCommands,
      actorId,
      client,
      source: `Event Start: ${def.label}`,
      now,
    });
    if (scope?.blocked) throw eventAdminScopeError(scope, def.label);
  }

  const eventModifiers = eventModifierList(config);
  let modifierSnapshot = null;
  if ((type === 'timed_modifiers' || type === 'wipe_eve') && eventModifiers.length > 0) {
    modifierSnapshot = await snapshotModifiersForStart({ connection: conn, type, def });
  }
  const initialRadius = type === 'shrinking_ring'
    ? Math.max(Number(config.options.minRadius) || 5, Number(config.radius) || 10)
    : Number(config.radius) || 10;
  const hotZonePoint = type === 'hot_zone' ? eventHotZonePoints(config)[0] ?? config.center : null;
  const id = uniqueId('cevent');
  const zoneSetup = ['shrinking_ring', 'hot_zone'].includes(type)
    ? buildEventZoneCommands({
        type,
        eventId: id,
        point: type === 'shrinking_ring' ? config.center : hotZonePoint,
        radius: initialRadius,
        radiationDamage: type === 'shrinking_ring' ? config.options.radiationDamage : 0,
      })
    : { zoneName: null, commands: [] };
  let effectiveDurationMinutes = config.durationMinutes;
  let nextWipeAt = null;
  if (type === 'wipe_eve' && config.options.followWipeSchedule) {
    const wipe = getDb()
      .prepare(
        'SELECT next_wipe_at FROM wipe_profiles WHERE guild_id = ? AND is_test = 0 AND next_wipe_at > ? ORDER BY next_wipe_at ASC LIMIT 1',
      )
      .get(String(guildId), Number(now));
    if (!wipe?.next_wipe_at) {
      throw new ValidationError('No upcoming wipe schedule is saved. Add a wipe profile or turn off Follow wipe schedule.');
    }
    nextWipeAt = Number(wipe.next_wipe_at);
    effectiveDurationMinutes = Math.max(1, Math.min(720, Math.ceil((nextWipeAt - Number(now)) / 60_000)));
  }
  const channelId = preferredChannelId(guildId, config);
  const endsAt = now + effectiveDurationMinutes * 60_000;
  const initialState = {
    startedAt: now,
    source,
    deliveryFingerprint: eventDeliveryFingerprint(type, config),
    lastBroadcastAt: type === 'most_wanted' ? now : 0,
    targetUserId: mostWantedTarget?.userId ?? null,
    targetGamertag: mostWantedTarget?.gamertag ?? null,
    lastWarningMinute: null,
    nodeWarningSent: false,
    modifierSnapshot,
    modifierApplied: false,
    zoneName: zoneSetup.zoneName,
    zoneActive: false,
    radius: initialRadius,
    shrinkStage: 0,
    ringWarningSent: false,
    eliminated: [],
    hotZoneIndex: 0,
    currentPoint: hotZonePoint,
    lastRotateAt: now,
    treasurePoint: type === 'treasure_hunt' ? pickTreasurePoint(config) : null,
    lastHintAt: type === 'treasure_hunt' ? now : 0,
    timetableTriggered: [],
    wipeWarningSent: false,
    wipeAt: nextWipeAt,
  };
  getDb()
    .prepare(
      `INSERT INTO custom_events
        (id, guild_id, event_type, status, channel_id, prize, duration_minutes, started_at, started_by, ends_at, created_at, state_json)
       VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      String(guildId),
      String(type),
      channelId,
      config.prize,
      effectiveDurationMinutes,
      now,
      actorId,
      endsAt,
      now,
      JSON.stringify(initialState),
    );

  for (const signup of signups) {
    getDb()
      .prepare('INSERT OR IGNORE INTO custom_event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)')
      .run(id, signup.user_id, signup.joined_at);
  }
  if (mostWantedTarget) {
    getDb()
      .prepare('INSERT OR IGNORE INTO custom_event_participants (event_id, user_id, joined_at) VALUES (?, ?, ?)')
      .run(id, mostWantedTarget.userId, now);
  }
  getDb().prepare('DELETE FROM custom_event_signups WHERE guild_id = ? AND event_type = ?').run(String(guildId), String(type));

  const participants = customEventParticipants(id);
  if (type === 'vehicle_rally') {
    for (const participant of participants) {
      updateParticipantProgress(id, participant.user_id, {
        level: 0,
        kills: 0,
        state: { nextCheckpoint: 0, startedAt: now, elapsedMs: 0 },
      });
    }
  }
  const dangerPoint = eventStartPoint(type, config) ?? initialState.treasurePoint ?? hotZonePoint;
  if (dangerPoint) {
    try {
      recordDangerPoint({
        guildId,
        kind: 'event',
        x: dangerPoint.x,
        y: dangerPoint.y,
        z: dangerPoint.z,
        now,
      });
    } catch (error) {
      log.warn(`Danger point event hook failed: ${error.message}`);
    }
  }
  const spawnCommands = buildEventSpawnCommands(type, config, {
    participantCount: participants.length,
    treasurePoint: initialState.treasurePoint,
  });
  const spawnResult = await runCommands(conn, spawnCommands, { countSpawns: true });
  const setupResult = await runCommands(conn, buildEventSetupCommands(type, config));
  if (zoneSetup.commands.length > 0) {
    await runCommands(conn, zoneSetup.commands);
    if (zoneSetup.zoneName) saveEventState(id, { zoneName: zoneSetup.zoneName, zoneActive: true });
  }
  if (modifierSnapshot !== null && eventModifiers.length > 0) {
    const applied = await runCommands(conn, buildSetModifierCommands(eventModifiers));
    if (applied.executed > 0) saveEventState(id, { modifierApplied: true });
  }

  // Gun Game loads the starter tier for every joined player before teleporting.
  if (type === 'gun_game') {
    const ladder = config.options.gunLadder ?? [];
    const tier = ladder[0];
    for (const participant of participants) {
      const link = getLink(guildId, participant.user_id);
      if (!link?.gamertag || !tier) continue;
      const loadout = buildGunGameLoadoutCommands({ gamertag: link.gamertag, tier, options: config.options });
      await sendEventDeliveryCommands({
        guildId,
        connection: conn,
        commands: loadout,
        actorId,
        client,
        source: `Event Start: ${def.label}`,
        now,
      });
      updateParticipantProgress(id, participant.user_id, { level: 0, kills: 0, state: { weapon: tier.weapon } });
    }
  }
  if (type === 'most_wanted' && mostWantedTarget) {
    await grantMostWantedKit({
      guildId,
      target: mostWantedTarget,
      config,
      connection: conn,
      actorId,
      client,
      source: `Event Start: ${def.label}`,
    });
  }

  const teleported = await teleportParticipants({
    guildId,
    connection: conn,
    participants,
    point: eventStartPoint(type, config),
  });

  const event = withParticipants(getCustomEvent(id));
  await announceStart({
    guildId,
    client,
    channelId,
    def,
    event,
    teleported,
    spawned: spawnResult.spawned,
    config,
  });

  const messageValues = eventMessageValues({ def, config, event, count: participants.length });
  sendGameSay(conn, renderEventText(config.options.startMessage, messageValues));
  if (type === 'shrinking_ring' && config.center) {
    sendGameSay(
      conn,
      `${def.label} started at grid ${gridRef(config.center.x, config.center.z)}. Radius ${Math.round(initialRadius)} m and shrinking!`,
    );
  } else if (type === 'hot_zone' && hotZonePoint) {
    sendGameSay(
      conn,
      `${def.label} started at grid ${gridRef(hotZonePoint.x, hotZonePoint.z)}. First kill inside the zone earns coins!`,
    );
  } else if (type === 'treasure_hunt' && initialState.treasurePoint) {
    sendGameSay(
      conn,
      renderEventText(config.options.riddleMessage, {
        riddle: config.options.riddle ?? EVENT_TYPE_DEFAULTS.treasure_hunt.riddle,
        grid: gridRef(initialState.treasurePoint.x, initialState.treasurePoint.z),
        radius: Math.round(Number(config.radius) || 10),
        event: def.label,
      }),
    );
  } else if (type === 'vehicle_rally') {
    sendGameSay(
      conn,
      `${def.label} started! Reach ${eventRallyCheckpoints(config).length} checkpoint(s) in order and press Rally Checkpoint in /events.`,
    );
  } else if (type === 'timed_modifiers') {
    sendGameSay(
      conn,
      `${def.label}: ${eventModifiers.map((entry) => `${entry.item} ${entry.modifier} x${entry.scale}`).join(', ')} for ${config.durationMinutes} min.`,
    );
  } else if (type === 'wipe_eve') {
    sendGameSay(
      conn,
      `${def.label} started! ${parseWipeTimetable(config.options.timetable).length} scheduled event(s) before the wipe.`,
    );
  } else if (type === 'most_wanted' && mostWantedTarget) {
    await broadcastMostWanted({ guildId, active: withParticipants(getCustomEvent(id)), config, client, connection: conn, now });
  } else if (type === 'fallout_nuke') {
    sendGameSay(conn, renderEventText(config.options.impactMessage ?? EVENT_TYPE_DEFAULTS.fallout_nuke.impactMessage, messageValues));
  } else if (type === 'alpha_pack' || type === 'shark_infestation') {
    const point = eventStartPoint(type, config);
    if (point) {
      sendGameSay(
        conn,
        `${def.label} at grid ${gridRef(point.x, point.z)}. ${spawnResult.spawned} entities spawned.`,
      );
    }
  }

  log.info(`${def.label} started in ${guildId} with ${participants.length} participant(s) via ${source}.`);
  return { event, spawned: spawnResult.spawned, setup: setupResult.executed, teleported, config };
}

/**
 * Adds one player to an active event (or the signup list), teleports/loads them
 * out and posts the configured in-game and Discord join message.
 */
export async function joinEventPlayer({
  guildId,
  type,
  userId,
  client = null,
  connection = null,
  source = 'discord',
  gamertag = null,
  now = Date.now(),
}) {
  const def = eventDef(type);
  if (!def) throw new ValidationError('Unknown event type.');
  const activeBefore = activeCustomEvent(guildId, type);
  if (activeBefore?.event_type === type && isParticipant(activeBefore.id, userId)) {
    return { joined: false, alreadyJoined: true, active: true, event: activeBefore, moved: false };
  }

  const result = joinCustomEvent({ guildId, type, userId, now });
  try {
    recordPassportEvent({ guildId, userId, mission: 'event_join', now });
  } catch (error) {
    log.warn(`Passport join hook failed: ${error.message}`);
  }
  try {
    const journeyKey = result.event?.id ?? activeBefore?.id ?? `${type}:${Math.floor(now / 86_400_000)}`;
    recordJourneyEvent({
      eventId: `custom:join:${journeyKey}:${userId}`,
      guildId,
      eventType: 'event_join',
      playerId: userId,
      eventStartAt: now,
      eventCompletedAt: now,
      source: 'custom_event',
      metadata: { eventType: type },
    });
    if (type === 'vehicle_rally') {
      recordJourneyEvent({
        eventId: `custom:rally:${journeyKey}:${userId}`,
        guildId,
        eventType: 'rally_join',
        playerId: userId,
        eventStartAt: now,
        eventCompletedAt: now,
        source: 'custom_event',
        metadata: { eventType: type },
      });
    }
  } catch (error) {
    log.warn(`Astro Journey join hook failed: ${error.message}`);
  }
  const config = getCustomEventConfig(guildId, type);
  const link = getLink(guildId, userId);
  const name = sanitizeGamertag(gamertag ?? link?.gamertag ?? '');
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;

  if (!result.active) {
    const count = listEventSignups(guildId, type).length;
    const values = eventMessageValues({ def, config, event: null, count });
    const channelId = preferredChannelId(guildId, config);
    const discordLine = renderEventText(config.options.discordJoinMessage, {
      ...values,
      player: `<@${userId}>`,
    });
    if (channelId && discordLine) {
      await sendChannel(client, channelId, {
        embeds: [buildEmbed({ description: discordLine, color: COLORS.success, footer: def.label })],
      });
    }
    return { ...result, moved: false, gamertag: name || null, values };
  }

  const active = activeCustomEvent(guildId, type);
  if (active?.event_type === type && active.status === 'lobby_open') {
    const count = active.participants.length;
    const max = Number(config.options.maxParticipants ?? config.options.maxPlayers) || 0;
    const min = Math.max(1, Number(config.options.minParticipants) || 1);
    const values = eventMessageValues({ def, config, event: active, count, extra: { max: max > 0 ? max : '∞', min } });
    const gameName = name || 'A player';
    if (conn) sendGameSay(conn, renderEventText(config.options.joinMessage, { ...values, player: gameName }));
    const channelId = active.channel_id ?? preferredChannelId(guildId, config);
    const discordLine = renderEventText(config.options.discordJoinMessage, {
      ...values,
      player: `<@${userId}>`,
    });
    if (channelId && discordLine) {
      await sendChannel(client, channelId, {
        embeds: [buildEmbed({ description: discordLine, color: COLORS.success, footer: def.label })],
      });
    }
    await postEventCard({ client, guildId, eventId: active.id, def, event: active, config });
    let transition = null;
    try {
      const { maybeStartLobbyEarly } = await import('./event-lobby-service.js');
      transition = await maybeStartLobbyEarly({ guildId, eventId: active.id, client, connection: conn, now });
    } catch (error) {
      log.warn(`Lobby early start check failed for ${def.label}: ${error.message}`);
    }
    return {
      joined: true,
      active: true,
      lobby: true,
      event: withParticipants(getCustomEvent(active.id)) ?? active,
      moved: false,
      gamertag: name || null,
      source,
      transition,
      started: transition?.outcome === 'started',
    };
  }
  let moved = false;
  if (active && name && conn?.connected) {
    if (type === 'gun_game') {
      const participant = getParticipant(active.id, userId);
      const ladder = config.options.gunLadder ?? [];
      const tier = ladder[Math.min(ladder.length - 1, Number(participant?.level) || 0)];
      if (tier) {
        const loadout = buildGunGameLoadoutCommands({ gamertag: name, tier, options: config.options });
        const actorId = eventDeliveryActor({ active, type: 'gun_game', config });
        await sendEventDeliveryCommands({
          guildId,
          connection: conn,
          commands: loadout,
          actorId,
          client,
          source: 'Event Join: Gun Game',
          now,
        });
      }
    }
    const point = eventStartPoint(type, config);
    if (point) {
      try {
        await conn.request(buildTeleportCommand({ gamertag: name, ...teleportPoint(point) }), 8000);
        moved = true;
      } catch (error) {
        log.warn(`Event join teleport failed for ${name}: ${error.message}`);
      }
    }
  }

  const fresh = activeCustomEvent(guildId, type) ?? active;
  const count = fresh?.participants?.length ?? 1;
  const values = eventMessageValues({ def, config, event: fresh, count });
  const gameName = name || 'A player';
  const gameLine = renderEventText(config.options.joinMessage, { ...values, player: gameName });
  if (conn) sendGameSay(conn, gameLine);

  const channelId = fresh?.channel_id ?? preferredChannelId(guildId, config);
  const discordLine = renderEventText(config.options.discordJoinMessage, {
    ...values,
    player: `<@${userId}>`,
  });
  if (channelId && discordLine) {
    await sendChannel(client, channelId, {
      embeds: [
        buildEmbed({
          description: discordLine,
          color: COLORS.success,
          footer: def.label,
        }),
      ],
    });
  }
  if (fresh) await postEventCard({ client, guildId, eventId: fresh.id, def, event: fresh, config });

  return {
    joined: true,
    active: true,
    event: fresh,
    moved,
    gamertag: name || null,
    source,
  };
}

/** Removes a player from an active event or the signup list and announces it. */
export async function leaveEventPlayer({
  guildId,
  type = null,
  userId,
  client = null,
  connection = null,
  eventId = null,
  gamertag = null,
  source = 'discord',
}) {
  let resolvedType = type;
  if (!resolvedType && eventId) resolvedType = getCustomEvent(eventId)?.event_type ?? null;
  const def = eventDef(resolvedType);
  if (!def) throw new ValidationError('Unknown event type.');
  const active = activeCustomEvent(guildId, resolvedType);
  const link = getLink(guildId, userId);
  const name = sanitizeGamertag(gamertag ?? link?.gamertag ?? '');
  const wasParticipant = active?.event_type === resolvedType && isParticipant(active.id, userId);
  const wasSignedUp = !wasParticipant && isSignedUp(guildId, resolvedType, userId);
  const removed = leaveCustomEvent({ guildId, type: resolvedType, userId });
  if (!removed) return { removed: false, active: Boolean(active), event: active };

  if (wasSignedUp) {
    const config = getCustomEventConfig(guildId, resolvedType);
    const count = listEventSignups(guildId, resolvedType).length;
    const values = eventMessageValues({ def, config, event: null, count });
    const channelId = preferredChannelId(guildId, config);
    const discordLine = renderEventText(config.options.discordLeaveMessage, {
      ...values,
      player: `<@${userId}>`,
    });
    if (channelId && discordLine) {
      await sendChannel(client, channelId, {
        embeds: [buildEmbed({ description: discordLine, color: COLORS.neutral, footer: def.label })],
      });
    }
  }

  if (wasParticipant && active) {
    const config = getCustomEventConfig(guildId, resolvedType);
    const fresh = activeCustomEvent(guildId, resolvedType) ?? active;
    const count = fresh?.participants?.length ?? 0;
    const values = eventMessageValues({ def, config, event: active, count });
    const gameName = name || 'A player';
    const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
    if (conn) sendGameSay(conn, renderEventText(config.options.leaveMessage, { ...values, player: gameName }));
    const channelId = active.channel_id ?? preferredChannelId(guildId, config);
    const discordLine = renderEventText(config.options.discordLeaveMessage, {
      ...values,
      player: `<@${userId}>`,
    });
    if (channelId && discordLine) {
      await sendChannel(client, channelId, {
        embeds: [buildEmbed({ description: discordLine, color: COLORS.neutral, footer: def.label })],
      });
    }
    if (fresh) await postEventCard({ client, guildId, eventId: fresh.id, def, event: fresh, config });
  }
  return { removed: true, active: wasParticipant, event: active, source };
}

/** Teleports a player who joins an event that is already running. */
export async function teleportEventJoin({ guildId, type, userId, connection = null }) {
  const active = activeCustomEvent(guildId, type);
  if (!active || active.event_type !== type) return false;
  const def = eventDef(type);
  if (!def || def.booth) return false;
  const config = getCustomEventConfig(guildId, type);
  const point = eventStartPoint(type, config);
  if (!point) return false;
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) return false;
  const link = getLink(guildId, userId);
  if (!link?.gamertag) return false;
  try {
    await conn.request(buildTeleportCommand({ gamertag: link.gamertag, ...teleportPoint(point) }), 8000);
    return true;
  } catch (error) {
    log.warn(`Event join teleport failed for ${link.gamertag}: ${error.message}`);
    return false;
  }
}

export async function finishCustomEvent({
  guildId,
  winnerId = null,
  actorId = null,
  now = Date.now(),
  client = null,
  connection = null,
  type = null,
} = {}) {
  const active = type ? activeCustomEvent(guildId, type) : activeCustomEvent(guildId);
  if (!active) throw new ValidationError('No custom event is running.');
  if (type && active.event_type !== type) {
    const def = eventDef(active.event_type);
    throw new ValidationError(`The running event is **${def?.label ?? active.event_type}**. Stop that event from its own card.`);
  }
  if (active.status === 'lobby_open') {
    throw new ValidationError('A lobby is open. Cancel the lobby before you end the event.');
  }
  const def = eventDef(active.event_type);
  const config = getCustomEventConfig(guildId, active.event_type);
  if (!winnerId) winnerId = eventProgressWinner(active, config);
  if (winnerId && active.event_type !== 'most_wanted' && !isParticipant(active.id, winnerId)) {
    throw new ValidationError('Pick a player who joined this event.');
  }

  const claimed = getDb()
    .prepare("UPDATE custom_events SET status = 'ended', ended_at = ?, winner_id = ? WHERE id = ? AND status = 'running'")
    .run(now, winnerId, active.id);
  if (Number(claimed.changes ?? 0) === 0) throw new ValidationError('That event already ended.');

  const options = config.options ?? {};
  let paid = 0;
  let payoutError = null;
  if (winnerId) {
    if (active.prize > 0) {
      try {
        paid = credit({
          guildId,
          userId: winnerId,
          amount: active.prize,
          kind: 'event_prize',
          respectCap: false,
          metadata: { eventId: active.id, eventType: active.event_type },
        }).credited;
      } catch (error) {
        payoutError = error.message;
        log.warn(`Event prize failed for ${winnerId}: ${error.message}`);
      }
    }
    try {
      addPlayerStat(guildId, winnerId, 'competition_wins', 1);
    } catch (error) {
      log.warn(`Event win stat failed for ${winnerId}: ${error.message}`);
    }
    try {
      recordEventWin({
        guildId,
        type: 'event',
        title: `${def?.label ?? 'Event'} won`,
        summary: `Won by <@${winnerId}> in ${def?.label ?? 'a custom event'}.`,
        userId: winnerId,
        prize: active.prize,
        occurredAt: now,
      });
    } catch (error) {
      log.warn(`Event history failed: ${error.message}`);
    }
    try {
      recordPassportEvent({ guildId, userId: winnerId, mission: 'event_win', now });
      if (active.event_type === 'treasure_hunt') {
        recordPassportEvent({ guildId, userId: winnerId, mission: 'treasure_claim', now });
      }
      if (active.event_type === 'vehicle_rally') {
        recordPassportEvent({ guildId, userId: winnerId, mission: 'rally_win', now });
      }
    } catch (error) {
      log.warn(`Passport win hook failed: ${error.message}`);
    }
    try {
      const common = {
        guildId,
        playerId: winnerId,
        eventStartAt: Number(active.started_at) || now,
        eventCompletedAt: now,
        placement: 1,
        outcome: 'winner',
        source: 'custom_event',
        metadata: { customEventId: active.id, eventType: active.event_type },
      };
      recordJourneyEvent({ ...common, eventId: `custom:win:${active.id}`, eventType: 'event_win' });
      if (active.event_type === 'treasure_hunt') {
        recordJourneyEvent({ ...common, eventId: `custom:treasure:${active.id}`, eventType: 'treasure_claim' });
      }
      if (active.event_type === 'vehicle_rally') {
        recordJourneyEvent({ ...common, eventId: `custom:rallywin:${active.id}`, eventType: 'rally_win' });
      }
    } catch (error) {
      log.warn(`Astro Journey win hook failed: ${error.message}`);
    }
  }

  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (conn?.connected && ['shrinking_ring', 'hot_zone'].includes(active.event_type)) {
    const zoneName = active.state?.zoneName;
    if (zoneName) {
      const restored = await runCommands(conn, [`zones.deletecustomzone "${safeQuoted(zoneName)}"`]);
      if (restored.failed === 0) saveEventState(active.id, { zoneActive: false });
      else log.warn(`Event zone restore will retry for ${active.id}: ${restored.failed} command(s) failed.`);
    }
  }
  if (conn?.connected && active.state?.modifierApplied) {
    const snapshot = Array.isArray(active.state.modifierSnapshot) ? active.state.modifierSnapshot : [];
    const restored = await runCommands(conn, buildRestoreModifierCommands(snapshot));
    if (restored.failed === 0) saveEventState(active.id, { modifierApplied: false });
    else log.warn(`Event modifier restore will retry for ${active.id}: ${restored.failed} command(s) failed.`);
  }
  const cleanup = buildEventCleanupCommands(active.event_type, config);
  if (cleanup.length > 0 && conn?.connected) await runCommands(conn, cleanup);

  // Reset the auto trigger cooldown after completion when this event repeats by
  // interval or player threshold.
  if (
    options.intervalMinutes > 0 ||
    options.minServerPlayers > 0 ||
    options.repeatMinutes > 0 ||
    options.minPlayers > 0
  ) {
    try {
      saveCustomEventConfig(guildId, active.event_type, {
        options: {
          lastAutoRunAt: now,
          lastRunCooldownMinutes: Number(options.intervalMinutes ?? options.repeatMinutes) || 0,
          lastRunWasCancelled: false,
        },
      });
    } catch (error) {
      log.warn(`Event cooldown reset failed: ${error.message}`);
    }
  }

  const channelId = active.channel_id ?? preferredChannelId(guildId, config);
  const description = winnerId
    ? `**${def?.label ?? 'Event'}** ended. Winner: <@${winnerId}>${active.prize > 0 ? ` · Prize: **${formatCoins(active.prize)}**${payoutError ? ` (payout failed: ${payoutError})` : ''}` : ''}.`
    : `**${def?.label ?? 'Event'}** ended without a winner.`;
  await sendChannel(client, channelId, {
    embeds: [
      buildEmbed({
        title: `${def?.emoji ?? '🏁'} ${def?.label ?? 'Event'} ended`,
        color: winnerId ? COLORS.success : COLORS.neutral,
        description,
        footer: 'AstroBot · custom event',
      }),
    ],
  });

  const ended = withParticipants(getCustomEvent(active.id));
  if (ended?.message_id) {
    await postEventCard({ client, guildId, eventId: active.id, def, event: ended, config });
  }

  if (conn) {
    const values = eventMessageValues({ def, config, event: active, count: 0 });
    const winnerLink = winnerId ? getLink(guildId, winnerId) : null;
    const winnerName = winnerLink?.gamertag ?? 'a player';
    if (active.event_type === 'most_wanted' && winnerId && winnerId === active.state?.targetUserId) {
      sendGameSay(
        conn,
        renderEventText(options.survivorMessage ?? EVENT_TYPE_DEFAULTS.most_wanted.survivorMessage, {
          ...values,
          player: winnerName,
        }),
      );
    } else if (active.event_type === 'gun_game' && winnerId) {
      const winnerTier = (options.gunLadder ?? [])[Math.max(0, (options.gunLadder ?? []).length - 1)];
      sendGameSay(
        conn,
        renderEventText(options.winnerMessage ?? EVENT_TYPE_DEFAULTS.gun_game.winnerMessage, {
          ...values,
          player: winnerName,
          weapon: winnerTier?.label ?? winnerTier?.weapon ?? 'final weapon',
        }),
      );
    } else {
      sendGameSay(
        conn,
        renderEventText(options.endMessage, {
          ...values,
          winnerText: winnerId ? ` Winner: ${winnerName}.` : '',
        }),
      );
    }
  }

  return { ...active, status: 'ended', winner_id: winnerId, ended_at: now, winnerId: winnerId ?? null, paid, payoutError };
}

/* ── Kill and chat log hooks ───────────────────────────────────────────────── */

export async function handleEventKill({
  guildId,
  event,
  killer = null,
  victim = null,
  client = null,
  connection = null,
  now = Date.now(),
}) {
  if (!guildId || !event) return null;
  for (const active of activeCustomEvents(guildId)) {
    if (active.status !== 'running') continue;
    const result = await handleEventKillForActive({ guildId, event, killer, victim, client, connection, now, active });
    if (result) return result;
  }
  return null;
}

async function handleEventKillForActive({
  guildId,
  event,
  killer = null,
  victim = null,
  client = null,
  connection = null,
  now = Date.now(),
  active,
}) {
  if (!active) return null;
  const config = getCustomEventConfig(guildId, active.event_type);
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;

  if (active.event_type === 'shrinking_ring') {
    if (event.npc || !killer?.userId) return null;
    const killerParticipant = getParticipant(active.id, killer.userId);
    if (!killerParticipant) return null;
    const victimParticipant = victim?.userId ? getParticipant(active.id, victim.userId) : null;
    const updated = updateParticipantProgress(active.id, killer.userId, {
      kills: (killerParticipant.kills ?? 0) + 1,
      state: { lastRingKillAt: now },
    });
    if (victimParticipant) {
      const eliminated = new Set((active.state?.eliminated ?? []).map(String));
      eliminated.add(String(victim.userId));
      saveEventState(active.id, { eliminated: [...eliminated] });
      const fresh = activeCustomEvent(guildId, 'shrinking_ring') ?? active;
      const alive = fresh.participants.filter((entry) => !eliminated.has(String(entry.user_id)));
      if (fresh.participants.length > 1 && alive.length === 1) {
        await finishCustomEvent({
          guildId,
          winnerId: alive[0].user_id,
          actorId: killer.userId,
          now,
          client,
          connection: conn,
          type: 'shrinking_ring',
        });
        return { action: 'ring_kill_win', userId: killer.userId, victimId: victim.userId, kills: updated.kills };
      }
    }
    return { action: 'ring_kill', userId: killer.userId, victimId: victim?.userId ?? null, kills: updated.kills };
  }

  if (active.event_type === 'gun_game') {
    if (event.npc || !killer?.userId || !victim?.userId) return null;
    const killerParticipant = getParticipant(active.id, killer.userId);
    if (!killerParticipant) return null;
    if (!isParticipant(active.id, victim.userId)) return null;
    // Count only kills inside the arena when the kill line carries coordinates.
    const arena = config.center;
    const coords = event.coordinates;
    if (arena && coords && Number.isFinite(Number(coords.x)) && Number.isFinite(Number(coords.z))) {
      const radius = Math.max(5, Number(config.radius) || 15);
      const distance = Math.hypot(Number(coords.x) - Number(arena.x), Number(coords.z) - Number(arena.z));
      if (distance > radius) return null;
    }
    const ladder = config.options.gunLadder ?? [];
    const level = Math.min(ladder.length - 1, Number(killerParticipant.level) || 0);
    const tier = ladder[level];
    if (!tier) return null;
    if (!weaponMatchesTier(event.weapon, tier.weapon)) return null;

    if (level >= ladder.length - 1) {
      await finishCustomEvent({
        guildId,
        winnerId: killer.userId,
        actorId: killer.userId,
        now,
        client,
        connection: conn,
        type: 'gun_game',
      });
      return { action: 'gun_game_win', userId: killer.userId };
    }

    const nextLevel = level + 1;
    const nextTier = ladder[nextLevel];
    const gamertag = killer.gamertag ?? getLink(guildId, killer.userId)?.gamertag ?? '';
    if (conn && gamertag) {
      const loadout = buildGunGameLoadoutCommands({ gamertag, tier: nextTier, options: config.options });
      const actorId = eventDeliveryActor({ active, type: 'gun_game', config });
      const delivery = await sendEventDeliveryCommands({
        guildId,
        connection: conn,
        commands: loadout,
        actorId,
        client,
        source: 'Event Advance: Gun Game',
        now,
        blockMode: 'warn',
      });
      if (delivery.blocked) return { action: 'admin_scope_blocked', userId: killer.userId, level };
    }
    const updated = updateParticipantProgress(active.id, killer.userId, {
      level: nextLevel,
      kills: (killerParticipant.kills ?? 0) + 1,
      state: { weapon: nextTier.weapon, lastKillAt: now },
    });
    const values = eventMessageValues({
      def: eventDef('gun_game'),
      config,
      event: active,
      player: gamertag || 'A player',
      count: active.participants.length,
      extra: { weapon: nextTier.label ?? nextTier.weapon },
    });
    if (conn) sendGameSay(conn, renderEventText(config.options.advanceMessage, values));
    return { action: 'gun_game_advance', userId: killer.userId, level: updated.level, weapon: nextTier.weapon };
  }

  if (active.event_type === 'most_wanted' && killer?.userId && victim) {
    const targetId = active.state?.targetUserId ? String(active.state.targetUserId) : null;
    const targetTag = String(active.state?.targetGamertag ?? '').toLowerCase();
    const victimId = victim.userId ? String(victim.userId) : null;
    const victimTag = String(victim.gamertag ?? event.victim?.name ?? '').toLowerCase();
    if ((targetId && victimId === targetId) || (targetTag && victimTag === targetTag)) {
      await finishCustomEvent({
        guildId,
        winnerId: killer.userId,
        actorId: killer.userId,
        now,
        client,
        connection: conn,
        type: 'most_wanted',
      });
      return { action: 'most_wanted_kill', userId: killer.userId };
    }
  }

  if (active.event_type === 'hot_zone') {
    if (event.npc || !killer?.userId) return null;
    const participant = getParticipant(active.id, killer.userId);
    if (!participant) return null;
    const zone = active.state?.currentPoint ?? eventHotZonePoints(config)[0] ?? config.center;
    const coords = event.coordinates;
    if (
      !zone ||
      !Number.isFinite(Number(zone.x)) ||
      !Number.isFinite(Number(zone.z)) ||
      !coords ||
      !Number.isFinite(Number(coords.x)) ||
      !Number.isFinite(Number(coords.z))
    ) {
      return null;
    }
    const radius = Math.max(1, Number(config.radius) || 10);
    const distance = Math.hypot(Number(coords.x) - Number(zone.x), Number(coords.z) - Number(zone.z));
    if (distance > radius) return null;
    const reward = Math.max(0, Number(config.options?.rewardPerKill) || 0);
    if (reward > 0) {
      try {
        credit({
          guildId,
          userId: killer.userId,
          amount: reward,
          kind: 'event_prize',
          respectCap: false,
          metadata: { eventId: active.id, eventType: active.event_type },
        });
      } catch (error) {
        log.warn(`Hot Zone reward failed for ${killer.userId}: ${error.message}`);
      }
    }
    const updated = updateParticipantProgress(active.id, killer.userId, {
      kills: (participant.kills ?? 0) + 1,
      state: { lastHotZoneKillAt: now },
    });
    try {
      recordPassportEvent({ guildId, userId: killer.userId, mission: 'hot_zone_kill', now });
    } catch (error) {
      log.warn(`Passport hot zone hook failed: ${error.message}`);
    }
    try {
      const hash = createHash('sha1')
        .update(`${active.id}:${killer.userId}:${now}:${event.raw ?? ''}`)
        .digest('hex')
        .slice(0, 16);
      recordJourneyEvent({
        eventId: `custom:hotzone:${hash}`,
        guildId,
        eventType: 'hot_zone_kill',
        playerId: killer.userId,
        eventStartAt: now,
        eventCompletedAt: now,
        source: 'custom_event',
        metadata: { customEventId: active.id, eventType: active.event_type },
      });
    } catch (error) {
      log.warn(`Astro Journey hot zone hook failed: ${error.message}`);
    }
    const gamertag = killer.gamertag ?? getLink(guildId, killer.userId)?.gamertag ?? 'A player';
    if (conn) {
      sendGameSay(
        conn,
        renderEventText(config.options.alertMessage ?? '{player} scored a Hot Zone kill for {prize}!', {
          player: gamertag,
          prize: formatCoins(reward),
          score: updated.kills,
          event: eventDef(active.event_type)?.label ?? 'Hot Zone',
        }),
      );
    }
    return { action: 'hot_zone_kill', userId: killer.userId, reward, kills: updated.kills };
  }

  if (active.event_type === 'boss_madness' && event.npc && killer?.userId) {
    const victimName = String(event.victim?.name ?? '');
    if (/bradley|apc|patrol|helicopter/i.test(victimName)) {
      const reward = Math.max(0, Number(config.options?.bossRewardPerKill) || 0);
      if (reward > 0) {
        try {
          credit({
            guildId,
            userId: killer.userId,
            amount: reward,
            kind: 'event_prize',
            respectCap: false,
            metadata: { eventId: active.id, eventType: active.event_type },
          });
        } catch (error) {
          log.warn(`Boss Madness reward failed for ${killer.userId}: ${error.message}`);
        }
      }
      try {
        recordPassportEvent({ guildId, userId: killer.userId, mission: 'boss_kill', now });
      } catch (error) {
        log.warn(`Passport boss hook failed: ${error.message}`);
      }
      try {
        const hash = createHash('sha1')
          .update(`${active.id}:${killer.userId}:${now}:${event.raw ?? ''}`)
          .digest('hex')
          .slice(0, 16);
        recordJourneyEvent({
          eventId: `custom:boss:${hash}`,
          guildId,
          eventType: 'boss_kill',
          playerId: killer.userId,
          eventStartAt: now,
          eventCompletedAt: now,
          source: 'custom_event',
          metadata: { customEventId: active.id, eventType: active.event_type },
        });
      } catch (error) {
        log.warn(`Astro Journey boss hook failed: ${error.message}`);
      }
      const gamertag = killer.gamertag ?? getLink(guildId, killer.userId)?.gamertag ?? 'A player';
      if (conn) {
        sendGameSay(
          conn,
          renderEventText(
            `{player} destroyed a boss and earned {prize}!`,
            { player: gamertag, prize: formatCoins(reward) },
          ),
        );
      }
      return { action: 'boss_kill', userId: killer.userId, reward };
    }
  }

  return null;
}

export async function handleEventChat({ guildId, gamertag, message, client = null, connection = null }) {
  if (!guildId || !gamertag || !message) return null;
  const actives = activeCustomEvents(guildId);
  if (actives.length === 0) return null;
  if (/^treasure\s+claim$/i.test(String(message).trim())) {
    const treasure = actives.find((entry) => entry.event_type === 'treasure_hunt' && entry.status === 'running');
    if (treasure) {
      const link = getLinkByGamertag(guildId, gamertag);
      const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
      if (!link?.user_id) return { action: 'treasure_claim', ignored: 'no-link', eventType: 'treasure_hunt' };
      try {
        const result = await claimTreasureEvent({
          guildId,
          userId: link.user_id,
          connection: conn,
          client,
        });
        return { action: 'treasure_claim', eventType: 'treasure_hunt', ...result };
      } catch (error) {
        if (conn) sendGameSay(conn, error.message || 'Could not claim the treasure.');
        return { action: 'treasure_claim', eventType: 'treasure_hunt', error: error.message };
      }
    }
  }
  const matches = [];
  for (const active of actives) {
    const def = eventDef(active.event_type);
    if (!def) continue;
    const config = getCustomEventConfig(guildId, active.event_type);
    const options = config.options ?? {};
    const action = parseQuickChatTrigger(message, eventChatPhraseLists(options));
    if (action) matches.push({ active, def, config, action });
  }
  if (matches.length === 0) return null;

  const link = getLinkByGamertag(guildId, gamertag);
  // One line runs one event action. Prefer the event the player already
  // belongs to, then a signup for that event, then the lobby/newest order.
  let chosen = matches[0];
  if (matches.length > 1 && link?.user_id) {
    const participantMatch = matches.find((entry) => isParticipant(entry.active.id, link.user_id));
    const signupMatch = matches.find((entry) => isSignedUp(guildId, entry.active.event_type, link.user_id));
    if (participantMatch) chosen = participantMatch;
    else if (signupMatch) chosen = signupMatch;
  }
  if (matches.length > 1) {
    log.debug(`Event chat "${message}" matched ${matches.length} active events; running ${chosen.active.event_type} only.`);
  }
  const { active, action } = chosen;
  if (!link?.user_id) return { action, ignored: 'no-link', eventType: active.event_type };
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  try {
    if (action === 'join') {
      const result = await joinEventPlayer({
        guildId,
        type: active.event_type,
        userId: link.user_id,
        client,
        connection: conn,
        source: 'game',
        gamertag,
      });
      return { action, eventType: active.event_type, ...result };
    }
    const result = await leaveEventPlayer({
      guildId,
      type: active.event_type,
      userId: link.user_id,
      client,
      connection: conn,
      gamertag,
      source: 'game',
    });
    return { action, eventType: active.event_type, ...result };
  } catch (error) {
    if (conn) sendGameSay(conn, error.message || 'Could not update event entry.');
    return { action, eventType: active.event_type, error: error.message };
  }
}

const EMOJI_STRIP = /[\uFE0F\u200D]/g;
const normalizeEmoji = (value) => String(value ?? '').replace(EMOJI_STRIP, '').trim().toLowerCase();

/** Handles Discord reaction add/remove on an event post. */
export async function handleEventReaction({
  guildId,
  messageId,
  userId,
  emojiName,
  added = true,
  client = null,
}) {
  if (!guildId || !messageId || !userId) return null;
  const row = getCustomEventByMessageId(messageId);
  if (!row || (row.status !== 'running' && row.status !== 'lobby_open') || String(row.guild_id) !== String(guildId)) return null;
  const config = getCustomEventConfig(guildId, row.event_type);
  const options = config.options ?? {};
  if (options.reactionsEnabled === false) return null;
  const joinEmoji = normalizeEmoji(options.joinEmoji ?? EVENT_OPTION_DEFAULTS.joinEmoji);
  const leaveEmoji = normalizeEmoji(options.leaveEmoji ?? EVENT_OPTION_DEFAULTS.leaveEmoji);
  const incoming = normalizeEmoji(emojiName);
  if (!incoming) return null;

  let action = null;
  if (incoming === joinEmoji) action = added ? 'join' : 'leave';
  else if (incoming === leaveEmoji) action = added ? 'leave' : null;
  if (!action) return null;

  const connection = runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (action === 'join') {
    const result = await joinEventPlayer({
      guildId,
      type: row.event_type,
      userId,
      client,
      connection,
      source: 'reaction',
    });
    return { action, ...result };
  }
  const result = await leaveEventPlayer({
    guildId,
    type: row.event_type,
    userId,
    client,
    connection,
    eventId: row.id,
    source: 'reaction',
  });
  return { action, ...result };
}

/* ── Bridge, Booth, status and tick ───────────────────────────────────────── */

export async function finishBridgeEvent({ guildId, userId, connection = null, client = null, now = Date.now() }) {
  const active = activeCustomEvent(guildId, 'bridge_building');
  if (!active) throw new ValidationError('No Bridge Building event is running.');
  if (!isParticipant(active.id, userId)) throw new ValidationError('Join the Bridge Building event first.');
  const config = getCustomEventConfig(guildId, 'bridge_building');
  if (!config.finish) throw new ValidationError('The finish point is not set.');
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const pose = await positionForUser({ guildId, userId, connection: conn });
  const position = pose.position;
  const distance = Math.hypot(
    Number(position.x) - Number(config.finish.x),
    Number(position.y) - Number(config.finish.y),
    Number(position.z) - Number(config.finish.z),
  );
  if (distance > config.radius) {
    throw new ValidationError(`You are **${Math.round(distance)} m** from the finish point. Get within **${Math.round(config.radius)} m** and press **I Finished** again.`);
  }
  getDb()
    .prepare('UPDATE custom_event_participants SET finished_at = ? WHERE event_id = ? AND user_id = ?')
    .run(now, active.id, String(userId));
  const result = await finishCustomEvent({
    guildId,
    winnerId: userId,
    actorId: userId,
    now,
    client,
    connection: conn,
    type: 'bridge_building',
  });
  return { ...result, distance };
}

/** Treasure Hunt claim: verifies the player is within the reach radius before paying. */
export async function claimTreasureEvent({ guildId, userId, connection = null, client = null, now = Date.now() }) {
  const active = activeCustomEvent(guildId, 'treasure_hunt');
  if (!active) throw new ValidationError('No Treasure Hunt event is running.');
  if (!isParticipant(active.id, userId)) throw new ValidationError('Join the Treasure Hunt event first.');
  const config = getCustomEventConfig(guildId, 'treasure_hunt');
  const point = active.state?.treasurePoint;
  if (!point) throw new ValidationError('The treasure point is not set for this event.');
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const pose = await positionForUser({ guildId, userId, connection: conn });
  const position = pose.position;
  const distance = Math.hypot(
    Number(position.x) - Number(point.x),
    Number(position.y) - Number(point.y),
    Number(position.z) - Number(point.z),
  );
  if (distance > config.radius) {
    throw new ValidationError(`You are **${Math.round(distance)} m** from the treasure. Get within **${Math.round(config.radius)} m** and claim again.`);
  }
  updateParticipantProgress(active.id, userId, { kills: 0, state: { claimedAt: now, claimDistance: distance } });
  const result = await finishCustomEvent({
    guildId,
    winnerId: userId,
    actorId: userId,
    now,
    client,
    connection: conn,
    type: 'treasure_hunt',
  });
  return { ...result, distance, claimed: true };
}

/** Vehicle Rally checkpoint check; the final checkpoint records the finish time. */
export async function advanceRallyCheckpoint({ guildId, userId, connection = null, client = null, now = Date.now() }) {
  const active = activeCustomEvent(guildId, 'vehicle_rally');
  if (!active) throw new ValidationError('No Vehicle Rally event is running.');
  const participant = getParticipant(active.id, userId);
  if (!participant) throw new ValidationError('Join the Vehicle Rally event first.');
  if (Number(participant.state?.elapsedMs) > 0) throw new ValidationError('You already finished the rally.');
  const config = getCustomEventConfig(guildId, 'vehicle_rally');
  const checkpoints = eventRallyCheckpoints(config);
  if (checkpoints.length === 0) throw new ValidationError('The finish point is not set.');
  const conn = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  if (!conn?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const index = Math.min(checkpoints.length - 1, Math.max(0, Number(participant.state?.nextCheckpoint) || 0));
  const target = checkpoints[index];
  const pose = await positionForUser({ guildId, userId, connection: conn });
  const position = pose.position;
  const distance = Math.hypot(
    Number(position.x) - Number(target.x),
    Number(position.y) - Number(target.y),
    Number(position.z) - Number(target.z),
  );
  if (distance > config.radius) {
    throw new ValidationError(
      `You are **${Math.round(distance)} m** from checkpoint **${index + 1}/${checkpoints.length}**. Get within **${Math.round(config.radius)} m** and try again.`,
    );
  }
  const next = index + 1;
  if (next >= checkpoints.length) {
    const startedAt = Number(participant.state?.startedAt) || Number(active.state?.startedAt) || now;
    const elapsedMs = Math.max(1, now - startedAt);
    updateParticipantProgress(active.id, userId, {
      kills: 0,
      state: { nextCheckpoint: next, finishedAt: now, elapsedMs, checkpointDistance: distance },
    });
    const fresh = activeCustomEvent(guildId, 'vehicle_rally') ?? active;
    const allFinished = fresh.participants.every((entry) => Number(entry.state?.elapsedMs) > 0);
    if (allFinished) {
      const winner = await finishVehicleRally({ guildId, active: fresh, config, connection: conn, client, now });
      return { checkpoint: next, total: checkpoints.length, distance, finished: true, eventEnded: true, winnerId: winner.winnerId, paid: winner.paid };
    }
    return { checkpoint: next, total: checkpoints.length, distance, finished: true, eventEnded: false, elapsedMs };
  }
  updateParticipantProgress(active.id, userId, {
    kills: 0,
    state: { nextCheckpoint: next, lastCheckpointAt: now, checkpointDistance: distance },
  });
  return { checkpoint: next, total: checkpoints.length, distance, finished: false, eventEnded: false };
}

async function finishVehicleRally({ guildId, active, config, connection = null, client = null, now = Date.now() }) {
  const finishers = [...(active.participants ?? [])]
    .filter((entry) => Number(entry.state?.elapsedMs) > 0)
    .sort((a, b) => Number(a.state.elapsedMs) - Number(b.state.elapsedMs));
  const winner = finishers[0] ?? null;
  if (!winner) throw new ValidationError('No rally player has finished yet.');
  const result = await finishCustomEvent({
    guildId,
    winnerId: winner.user_id,
    now,
    client,
    connection,
    type: 'vehicle_rally',
  });
  if (connection) {
    sendGameSay(
      connection,
      renderEventText(config.options.winnerMessage ?? '{player} won {event} in {time}!', {
        player: getLink(guildId, winner.user_id)?.gamertag ?? 'A player',
        event: eventDef('vehicle_rally')?.label ?? 'Vehicle Rally',
        time: `${(Number(winner.state.elapsedMs) / 1000).toFixed(1)}s`,
      }),
    );
  }
  return { ...result, winnerId: result.winner_id ?? winner.user_id };
}

export function stopBoothEvent(guildId, now = Date.now()) {
  const round = endTheBoothRound(guildId, now);
  if (!round) throw new ValidationError('No Booth round is running.');
  return round;
}

export function boothProblemsForGuild(config) {
  return theBoothProblems(config);
}

export function boothEventStatus(guildId) {
  const round = activeTheBoothRound(guildId);
  if (!round) return { active: false, text: 'No Booth round is running.' };
  const left = Math.max(0, Math.ceil((round.endsAt - Date.now()) / 60_000));
  return { active: true, text: `Round running · **${round.outcomes.length}** roll(s) · about **${left} min** left.` };
}

export function activeEventSummary(guildId) {
  const actives = activeCustomEvents(guildId);
  if (actives.length > 0) {
    const lines = actives.map((active) => {
      const def = eventDef(active.event_type);
      const config = getCustomEventConfig(guildId, active.event_type);
      const left = Math.max(0, Math.ceil((Number(active.ends_at) - Date.now()) / 60_000));
      if (active.status === 'lobby_open') {
        const max = Number(config.options?.maxParticipants ?? config.options?.maxPlayers) || 0;
        const min = Math.max(1, Number(config.options?.minParticipants) || 1);
        const seconds = Math.max(0, Math.ceil((Number(active.ends_at) - Date.now()) / 1000));
        return `**${def?.label ?? active.event_type}** lobby is open · **${active.participants.length}/${max > 0 ? max : '∞'}** joined (min **${min}**) · closes in **${seconds}s**.`;
      }
      return `**${def?.label ?? active.event_type}** is running · **${active.participants.length}** joined · about **${left} min** left.`;
    });
    return { active: true, count: actives.length, line: lines.join('\n') };
  }
  const booth = boothEventStatus(guildId);
  if (booth.active) return { active: true, line: booth.text };
  return { active: false, line: 'No event is running.' };
}

/** Saves the configured event area as a real Rust zone (`kill_zones`). */
export function createEventZone({ guildId, type, createdBy = null }) {
  const def = eventDef(type);
  if (!def || def.booth) throw new ValidationError('Choose a custom event to create a zone for.');
  const config = getCustomEventConfig(guildId, type);
  const points = [];
  if (type === 'node_houses') {
    points.push(...eventHouses(config));
  } else {
    const point = config.center ?? config.start ?? null;
    if (point) points.push(point);
  }
  if (points.length === 0) throw new ValidationError('Set an event point first, then create its zone.');
  const existing = listZones(guildId);
  const radius = Math.max(15, Math.min(5000, Number(config.radius) || 15));
  const zones = [];
  const commands = [];
  const round = (value) => Math.round(Number(value) * 100) / 100;
  const safeName = (value) => String(value ?? '').replaceAll('"', "'");
  points.forEach((point, index) => {
    const baseName = points.length > 1 ? `${def.label} House ${index + 1}` : `${def.label} Zone`;
    const name = baseName.slice(0, 60);
    if (existing.some((zone) => zone.name === name)) return;
    const zone = addZone({
      guildId,
      name,
      mode: 'pvp',
      shape: { type: 'circle', x: Number(point.x), z: Number(point.z), radius },
      createdBy,
    });
    zones.push(zone);
    const quoted = safeName(name);
    commands.push(
      `zones.createcustomzone "${quoted}" (${round(point.x)},${round(point.y)},${round(point.z)}) 0 Sphere ${round(radius)} 1 1 0 0 0`,
      `zones.editcustomzone "${quoted}" showarea 1`,
      `zones.editcustomzone "${quoted}" color (255,196,0)`,
      `zones.editcustomzone "${quoted}" showchatmessage 1`,
    );
  });
  return { zones, total: points.length, commands };
}

/** Creates the bot zone rows, then sends the native Rust custom zones if the server is connected. */
export async function createEventZonesLive({ guildId, type, createdBy = null, connection = null }) {
  const result = createEventZone({ guildId, type, createdBy });
  if (result.commands.length === 0) return { ...result, failures: [] };
  if (!connection?.connected) return { ...result, failures: [{ command: 'zones.createcustomzone', error: 'Rust server is not connected.' }] };
  const failures = await runZoneCommands({ guildId, connection, commands: result.commands });
  return { ...result, failures };
}

function guildOnlineCount(guildId, rconManager, override) {
  if (typeof override === 'function') return Number(override(guildId)) || 0;
  if (typeof override === 'number') return override;
  const names = rconManager?.onlinePlayers?.(guildId) ?? [];
  return new Set(names).size;
}

/** Cleans up modifier/zone effects left behind when a bot crash skipped finish cleanup. */
export async function recoverEventEffects({ rconManager = null } = {}) {
  const manager = rconManager ?? runtime.rconManager;
  const rows = getDb()
    .prepare("SELECT * FROM custom_events WHERE status NOT IN ('running', 'lobby_open')")
    .all();
  let recovered = 0;
  for (const row of rows) {
    const state = parseJson(row.state_json, {});
    if (!state.modifierApplied && !state.zoneActive) continue;
    const conn = manager?.connectionFor?.(row.guild_id) ?? null;
    if (!conn?.connected) continue;
    const patch = {};
    if (state.zoneActive && state.zoneName) {
      const result = await runCommands(conn, [`zones.deletecustomzone "${safeQuoted(state.zoneName)}"`]);
      if (result.failed === 0) patch.zoneActive = false;
    } else if (state.zoneActive) {
      patch.zoneActive = false;
    }
    if (state.modifierApplied) {
      const result = await runCommands(conn, buildRestoreModifierCommands(state.modifierSnapshot ?? []));
      if (result.failed === 0) patch.modifierApplied = false;
    }
    if (Object.keys(patch).length === 0) continue;
    saveEventState(row.id, patch);
    recovered += 1;
  }
  return recovered;
}

/** Ends expired events, sends countdowns, advances timed events and recovers stale effects. */
export async function tickCustomEvents({
  client = null,
  now = Date.now(),
  rconManager = null,
  onlineCount = null,
} = {}) {
  const manager = rconManager ?? runtime.rconManager;
  let closed = 0;
  await recoverEventEffects({ rconManager: manager }).catch((error) => {
    log.warn(`Event effect recovery failed: ${error.message}`);
  });
  const rows = getDb().prepare("SELECT * FROM custom_events WHERE status = 'running'").all();

  for (const row of rows) {
    const active = withParticipants(getCustomEvent(row.id));
    if (!active) continue;
    const def = eventDef(active.event_type);
    const config = getCustomEventConfig(row.guild_id, active.event_type);
    const options = config.options ?? {};
    const conn = manager?.connectionFor?.(row.guild_id) ?? null;
    const remaining = Number(active.ends_at) - now;

    if (remaining <= 0) {
      let winnerId = null;
      if (active.event_type === 'most_wanted') winnerId = active.state?.targetUserId ?? null;
      try {
        await finishCustomEvent({
          guildId: row.guild_id,
          winnerId,
          now,
          client,
          connection: conn,
          type: active.event_type,
        });
        closed += 1;
      } catch (error) {
        log.warn(`Event expiry failed for ${row.id}: ${error.message}`);
      }
      continue;
    }

    const remainingMinutes = Math.max(1, Math.ceil(remaining / 60_000));
    if (active.event_type === 'shrinking_ring') {
      const intervalMs = Math.max(1, Number(options.shrinkIntervalMinutes) || 2) * 60_000;
      const minRadius = Math.max(2, Number(options.minRadius) || 5);
      const step = Math.max(0.5, Number(options.shrinkStep) || 1);
      let radius = Math.max(minRadius, Number(active.state?.radius) || Number(config.radius) || 10);
      let stage = Number(active.state?.shrinkStage) || 0;
      const targetStage = Math.floor(Math.max(0, now - (Number(active.state?.startedAt) || Number(active.started_at) || now)) / intervalMs);
      let changed = false;
      let steps = 0;
      while (stage < targetStage && radius > minRadius && steps < 20) {
        radius = Math.max(minRadius, radius - step);
        stage += 1;
        steps += 1;
        changed = true;
      }
      if (stage < targetStage) stage = targetStage;
      if (changed) {
        if (conn && active.state?.zoneName) {
          await runCommands(conn, [
            `zones.editcustomzone "${safeQuoted(active.state.zoneName)}" size ${round(radius)}`,
            `zones.editcustomzone "${safeQuoted(active.state.zoneName)}" radiationdamage ${Number(options.radiationDamage) || 0}`,
          ]);
        }
        if (conn) sendGameSay(conn, `Radiation Ring shrinks to ${Math.round(radius)} m! Stay inside the ring.`);
      }
      const eliminated = new Set((active.state?.eliminated ?? []).map(String));
      let eliminatedChanged = false;
      const center = config.center;
      if (center && radius > 0) {
        for (const participant of active.participants) {
          if (eliminated.has(String(participant.user_id))) continue;
          const gamertag = getLink(row.guild_id, participant.user_id)?.gamertag;
          if (!gamertag) continue;
          const pos = trackedPosition(row.guild_id, gamertag, 60_000);
          if (!pos) continue;
          const distance = Math.hypot(Number(pos.x) - Number(center.x), Number(pos.z) - Number(center.z));
          if (distance > radius) {
            eliminated.add(String(participant.user_id));
            eliminatedChanged = true;
            if (conn) sendGameSay(conn, `${gamertag} was caught outside the Radiation Ring!`);
          }
        }
      }
      if (changed || eliminatedChanged) {
        saveEventState(active.id, { radius, shrinkStage: stage, eliminated: [...eliminated] });
      }
      const alive = active.participants.filter((entry) => !eliminated.has(String(entry.user_id)));
      if (active.participants.length > 1 && alive.length === 1) {
        try {
          await finishCustomEvent({
            guildId: row.guild_id,
            winnerId: alive[0].user_id,
            now,
            client,
            connection: conn,
            type: 'shrinking_ring',
          });
          closed += 1;
        } catch (error) {
          log.warn(`Shrinking ring winner finish failed for ${row.id}: ${error.message}`);
        }
        continue;
      }
      const warnMinutes = Number(options.warningMinutes) || 0;
      if (warnMinutes > 0 && !active.state?.ringWarningSent && remaining <= warnMinutes * 60_000) {
        if (conn) {
          sendGameSay(conn, `Radiation Ring: ${remainingMinutes} minute(s) left. Final radius ${minRadius} m.`);
        }
        saveEventState(active.id, { ringWarningSent: true });
      }
    }

    if (active.event_type === 'hot_zone') {
      const intervalMs = Math.max(1, Number(options.rotateMinutes) || 5) * 60_000;
      const lastRotateAt = Number(active.state?.lastRotateAt) || Number(active.state?.startedAt) || Number(active.started_at) || now;
      if (now - lastRotateAt >= intervalMs) {
        const points = eventHotZonePoints(config);
        if (points.length > 1) {
          const nextIndex = (Math.max(0, Number(active.state?.hotZoneIndex) || 0) + 1) % points.length;
          const point = points[nextIndex];
          if (conn && active.state?.zoneName) {
            await runCommands(conn, [
              `zones.editcustomzone "${safeQuoted(active.state.zoneName)}" position (${round(point.x)},${round(point.y)},${round(point.z)})`,
            ]);
          }
          if (conn) {
            sendGameSay(
              conn,
              `Hot Zone moved to grid ${gridRef(point.x, point.z)}. Kill inside the zone for coins!`,
            );
          }
          saveEventState(active.id, { hotZoneIndex: nextIndex, currentPoint: point, lastRotateAt: now });
        } else {
          saveEventState(active.id, { lastRotateAt: now });
        }
      }
    }

    if (active.event_type === 'treasure_hunt') {
      const hintMs = Math.max(0, Number(options.hintMinutes) || 0) * 60_000;
      const point = active.state?.treasurePoint;
      if (hintMs > 0 && point && now - (Number(active.state?.lastHintAt) || 0) >= hintMs) {
        if (conn) {
          sendGameSay(
            conn,
            renderEventText(options.riddleMessage, {
              riddle: options.riddle ?? EVENT_TYPE_DEFAULTS.treasure_hunt.riddle,
              grid: gridRef(point.x, point.z),
              radius: Math.round(Number(config.radius) || 10),
              event: def?.label ?? 'Treasure Hunt',
            }),
          );
        }
        saveEventState(active.id, { lastHintAt: now });
      }
    }

    if (active.event_type === 'vehicle_rally' && active.participants.length > 0) {
      const allFinished = active.participants.every((entry) => Number(entry.state?.elapsedMs) > 0);
      if (allFinished) {
        try {
          await finishVehicleRally({
            guildId: row.guild_id,
            active,
            config,
            connection: conn,
            client,
            now,
          });
          closed += 1;
        } catch (error) {
          log.warn(`Vehicle rally finish failed for ${row.id}: ${error.message}`);
        }
        continue;
      }
    }

    if (active.event_type === 'timed_modifiers' || active.event_type === 'wipe_eve') {
      const warnMinutes = Number(options.warningMinutes) || 0;
      if (warnMinutes > 0 && !active.state?.effectWarningSent && remaining <= warnMinutes * 60_000) {
        if (conn) {
          sendGameSay(
            conn,
            active.event_type === 'wipe_eve'
              ? `Wipe Eve: ${remainingMinutes} minute(s) until wipe.`
              : `${def?.label ?? 'Timed Modifier Event'} ends in ${remainingMinutes} minute(s).`,
          );
        }
        saveEventState(active.id, { effectWarningSent: true });
      }
    }

    if (active.event_type === 'wipe_eve') {
      const steps = parseWipeTimetable(options.timetable);
      const triggered = new Set(active.state?.timetableTriggered ?? []);
      let changed = false;
      for (const step of steps) {
        const key = `${step.minutes}:${step.event}`;
        if (triggered.has(key)) continue;
        if (remaining > step.minutes * 60_000) continue;
        if (conn) {
          await runCommands(conn, [`events.triggerevent "${step.event}"`]);
          sendGameSay(
            conn,
            renderEventText(options.alertMessage ?? EVENT_TYPE_DEFAULTS.wipe_eve.alertMessage, {
              event: step.event.replace(/^event_/, '').replace(/_/g, ' ').toUpperCase(),
              minutes: remainingMinutes,
            }),
          );
        }
        triggered.add(key);
        changed = true;
      }
      if (changed) saveEventState(active.id, { timetableTriggered: [...triggered] });
    }

    if (active.event_type === 'node_houses') {
      const warnMinutes = Number(options.warningMinutes) || 0;
      if (warnMinutes > 0 && !active.state.nodeWarningSent && remaining <= warnMinutes * 60_000) {
        if (conn) {
          sendGameSay(
            conn,
            renderEventText(`${def?.label ?? 'Node Houses'} closes in {minutes} minute(s). Finish farming!`, {
              minutes: remainingMinutes,
            }),
          );
        }
        saveEventState(active.id, { nodeWarningSent: true });
      }
    }

    if (active.event_type === 'docked_cargo' || active.event_type === 'fallout_nuke') {
      const warnMinutes = Number(options.warningMinutes) || 0;
      if (
        warnMinutes > 0 &&
        remaining <= warnMinutes * 60_000 &&
        Number(active.state.lastWarningMinute) !== remainingMinutes
      ) {
        const template =
          active.event_type === 'fallout_nuke'
            ? options.alertMessage ?? EVENT_TYPE_DEFAULTS.fallout_nuke.alertMessage
            : '{event} arrived. {minutes} minute(s) left.';
        if (conn) {
          sendGameSay(
            conn,
            renderEventText(template, {
              event: def?.label ?? 'Event',
              minutes: remainingMinutes,
            }),
          );
        }
        saveEventState(active.id, { lastWarningMinute: remainingMinutes });
      }
    }

    if (active.event_type === 'most_wanted') {
      const interval = Math.max(1, Number(options.broadcastMinutes) || 2) * 60_000;
      if (now - (Number(active.state.lastBroadcastAt) || 0) >= interval) {
        await broadcastMostWanted({
          guildId: row.guild_id,
          active: withParticipants(getCustomEvent(active.id)) ?? active,
          config,
          client,
          connection: conn,
          now,
        });
      }
    }
  }

  // Automatic starts now run in the 60-second EventScheduler (event-scheduler.js).
  return closed;
}

export function startCustomEventsLoop({ client = null, intervalMs = 30_000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await tickCustomEvents({ client });
    } catch (error) {
      log.warn(`Custom event tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 10_000);
  first.unref?.();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}
