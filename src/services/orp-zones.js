import path from 'node:path';
import { env } from '../config/env.js';
import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { createJsonStore, removeZones, runZoneCommands } from './zones/zone-store.js';
import { parseColorList, rgbToHex, rgbTuple } from './zones/colors.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { getTeamForUser } from '../db/repositories/teams.js';
import { listMembers } from '../db/repositories/teams.js';
import { fetchOnlinePlayers } from './link-service.js';
import { trackedPosition } from './position-tracker.js';
import { playerPose, positionForUser } from './player-pose.js';
import { matchesAnyChatPhrase } from '../utils/chat-text.js';

const log = createLogger('orp');

/**
 * Offline raid protection, built from one Sphere custom zone per base.
 *
 * A zone is Online while a tracked member plays: the dome is yellow and raids
 * work as normal. When the last member leaves it goes Pending for the
 * activation time. After that it is Protected: red dome, no building damage.
 * A member who returns sets it back to Online at once. A zone that stays
 * offline past the expiry time is deleted, so dead bases can decay.
 */

const store = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'orp-zones.json'),
  key: 'zones',
  label: 'orp',
});

export const ORP_STATES = Object.freeze(['online', 'pending', 'protected']);
export const ORP_COLORS = Object.freeze({ online: 'yellow', pending: 'orange', protected: 'red' });
export const ORP_LIMITS = Object.freeze({
  minRadius: 3,
  maxRadius: 100,
  maxSpacing: 100,
  maxActivation: 240,
  maxExpiresHours: 168,
  maxRadiation: 100,
});

export function orpRead() {
  return store.read();
}

const write = store.write;

/** Admin settings with safe defaults, so an old guild row still works. */
export function orpConfig(settings = {}) {
  const source = settings?.orpZone ?? {};
  const clamp = (value, min, max, fallback) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
  };
  return {
    enabled: Boolean(source.enabled),
    radius: clamp(source.radius, ORP_LIMITS.minRadius, ORP_LIMITS.maxRadius, 30),
    minDistance: clamp(source.minDistance, 0, ORP_LIMITS.maxSpacing, 10),
    activationMinutes: clamp(source.activationMinutes, 0, ORP_LIMITS.maxActivation, 15),
    expiresHours: clamp(source.expiresHours, 1, ORP_LIMITS.maxExpiresHours, 24),
    npcDamage: Boolean(source.npcDamage),
    buildingDamage: Boolean(source.buildingDamage),
    radiation: clamp(source.radiation, 0, ORP_LIMITS.maxRadiation, 0),
  };
}

export function orpZoneName(userId) {
  return `orp_${String(userId).replace(/\D/g, '').slice(-12)}`;
}

export function orpColorWord(state) {
  return ORP_COLORS[state] ?? ORP_COLORS.online;
}

const round = (value) => Math.round(Number(value) * 100) / 100;

/** Commands that create the dome with its first look and rules. */
export function buildOrpZoneCommands({ zoneName, x, y, z, radius, config }) {
  const rgb = parseColorList(orpColorWord('online'), { max: 1, fallback: 'yellow' })[0];
  return [
    `zones.createcustomzone "${zoneName}" (${round(x)},${round(y)},${round(z)}) 0 Sphere ${round(radius)} 0 ${config.npcDamage ? 1 : 0} ${config.radiation} 1 0`,
    `zones.editcustomzone "${zoneName}" showarea 1`,
    `zones.editcustomzone "${zoneName}" color ${rgbTuple(rgb)}`,
    `zones.editcustomzone "${zoneName}" showchatmessage 1`,
    `zones.editcustomzone "${zoneName}" entermessage "ORP zone: online. Raiders can damage this base."`,
    `zones.editcustomzone "${zoneName}" leavemessage "You left the ORP zone."`,
  ];
}

/** The two edits a state change needs: the dome colour and building damage. */
export function buildOrpStateCommands({ zoneName, state, config }) {
  const rgb = parseColorList(orpColorWord(state), { max: 1, fallback: 'yellow' })[0];
  const allowDamage = state === 'protected' ? (config.buildingDamage ? 1 : 0) : 1;
  const enter =
    state === 'online'
      ? 'ORP zone: online. Raiders can damage this base.'
      : state === 'pending'
        ? 'ORP zone: the owners are offline. Protection starts soon.'
        : 'ORP zone: protected. Building damage is off.';
  return [
    `zones.editcustomzone "${zoneName}" color ${rgbTuple(rgb)}`,
    `zones.editcustomzone "${zoneName}" allowbuildingdamage ${allowDamage}`,
    `zones.editcustomzone "${zoneName}" entermessage "${enter}"`,
  ];
}

/**
 * The state after one check. Pure and total, so the smoke test can run every
 * step without a server: online -> pending -> protected -> expired.
 */
export function nextOrpState(zone, { now = Date.now(), membersOnline = 0, activationMinutes = 15, expiresHours = 24 } = {}) {
  const state = ORP_STATES.includes(zone?.state) ? zone.state : 'online';

  if (membersOnline > 0) {
    return { state: 'online', expired: false, changed: state !== 'online', offlineSince: null, protectedAt: null };
  }

  const offlineSince = Number(zone?.offlineSince) || now;
  const activationMs = Math.max(0, Number(activationMinutes) || 0) * 60_000;
  const expiresMs = Math.max(1, Number(expiresHours) || 24) * 3_600_000;
  if (now - offlineSince >= expiresMs) {
    return { state: 'expired', expired: true, changed: true, offlineSince, protectedAt: zone?.protectedAt ?? null };
  }

  if (state === 'online') {
    return { state: 'pending', expired: false, changed: true, offlineSince: now, protectedAt: null };
  }

  if (state === 'pending') {
    if (activationMs === 0 || now - offlineSince >= activationMs) {
      return { state: 'protected', expired: false, changed: true, offlineSince, protectedAt: now };
    }
    return { state: 'pending', expired: false, changed: false, offlineSince, protectedAt: null };
  }

  return { state: 'protected', expired: false, changed: false, offlineSince, protectedAt: zone?.protectedAt ?? null };
}

/** Time left in the current step, for the panels and replies. */
export function orpStateText(zone, config, now = Date.now()) {
  if (!zone) return 'No zone.';
  if (zone.state === 'protected') {
    const left = Number(zone.offlineSince) + config.expiresHours * 3_600_000 - now;
    return left > 0 ? `Protected · expires in ${Math.ceil(left / 60_000)} min` : 'Protected · expires soon';
  }
  if (zone.state === 'pending') {
    const left = Number(zone.offlineSince) + config.activationMinutes * 60_000 - now;
    return left > 0 ? `Pending · protects in ${Math.ceil(left / 60_000)} min` : 'Pending · protecting now';
  }
  return 'Online · raids allowed';
}

/** Gamertags of the tracked players: the whole clan, or the owner alone. */
export function orpMemberNames({ guildId, zone }) {
  const ids = [];
  if (zone.teamId) {
    try {
      for (const member of listMembers(zone.teamId)) {
        if (member?.user_id) ids.push(String(member.user_id));
      }
    } catch (error) {
      log.warn(`Could not read team ${zone.teamId}: ${error.message}`);
    }
  }
  if (String(zone.ownerUserId)) ids.push(String(zone.ownerUserId));

  const names = new Set();
  for (const id of new Set(ids)) {
    try {
      const link = getLink(guildId, id);
      if (link?.gamertag) names.add(String(link.gamertag));
    } catch (error) {
      log.warn(`Could not read link for ${id}: ${error.message}`);
    }
  }
  return [...names];
}

export async function listOrpZones({ guildId = null } = {}) {
  const state = await store.read();
  return state.zones.filter((zone) => guildId == null || String(zone.guildId) === String(guildId));
}

export async function findOrpZone({ guildId, userId = null, zoneName = null }) {
  const zones = await listOrpZones({ guildId });
  if (zoneName) return zones.find((zone) => zone.zoneName === zoneName || zone.name === zoneName) ?? null;
  if (!userId) return null;
  return zones.find((zone) => String(zone.ownerUserId) === String(userId)) ?? null;
}

function distance(a, b) {
  return Math.hypot(Number(a.x) - Number(b.x), Number(a.z) - Number(b.z));
}

/** Refuses a dome that would overlap another dome plus the spacing rule. */
export function orpSpacingError({ zones, x, z, radius, minDistance }) {
  for (const other of zones ?? []) {
    const gap = distance(other, { x, z });
    const need = Number(other.radius ?? radius) + Number(radius) + Number(minDistance ?? 0);
    if (gap < need) {
      return `This dome would overlap **${other.name}** (${Math.round(gap)} m away, needs ${Math.round(need)} m). Move to another spot.`;
    }
  }
  return null;
}

export async function createOrpZone({ guildId, connection, userId, position, config, teamId = null, name = null, now = () => Date.now() }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  if (!config.enabled) throw new ValidationError('ORP is turned off on this server. A staff member can turn it on.');

  const state = await store.read();
  const mine = state.zones.find((zone) => String(zone.guildId) === String(guildId) && String(zone.ownerUserId) === String(userId));
  if (mine) throw new ValidationError(`You already have an ORP zone (**${mine.name}**). Remove it first.`);

  const guildZones = state.zones.filter((zone) => String(zone.guildId) === String(guildId));
  const spacing = orpSpacingError({ zones: guildZones, x: position.x, z: position.z, radius: config.radius, minDistance: config.minDistance });
  if (spacing) throw new ValidationError(spacing);

  const zoneName = orpZoneName(userId);
  const label = name ? String(name).trim().slice(0, 20) : `base_${String(userId).slice(-4)}`;
  const commands = buildOrpZoneCommands({ zoneName, x: position.x, y: position.y, z: position.z, radius: config.radius, config });
  const failures = await runZoneCommands({ guildId, connection, commands });
  if (failures.length > 0) {
    await removeZones({ guildId, connection, zoneNames: [zoneName] }).catch(() => null);
    throw new ValidationError(`The server refused the ORP zone: ${failures[0].slice(0, 250)}`);
  }

  const zone = {
    name: label,
    zoneName,
    guildId: String(guildId),
    ownerUserId: String(userId),
    teamId: teamId ? String(teamId) : null,
    x: round(position.x),
    y: round(position.y),
    z: round(position.z),
    radius: config.radius,
    state: 'online',
    offlineSince: null,
    protectedAt: null,
    createdAt: now(),
    updatedAt: now(),
  };
  state.zones.push(zone);
  await write(state);
  log.info(`ORP zone ${zone.name} for ${userId} at ${zone.x},${zone.z} radius ${zone.radius}.`);
  return zone;
}

/** The whole player flow: linked player, live position, team, zone. */
export async function setOrpHere({ guildId, connection, userId, config, name = null, now = () => Date.now() }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const link = getLink(guildId, userId);
  if (!link) throw new ValidationError('Link your player first, with `/link`. The bot tracks online members by their game name.');
  const pose = await positionForUser({ guildId, userId, connection });
  const team = getTeamForUser(guildId, userId);
  return createOrpZone({
    guildId,
    connection,
    userId,
    position: pose.position,
    config,
    teamId: team?.id ?? null,
    name,
    now,
  });
}

export async function removeOrpZone({ guildId, connection, userId = null, zoneName = null, isStaff = false }) {
  const state = await store.read();
  const zone = state.zones.find(
    (entry) =>
      String(entry.guildId) === String(guildId) &&
      (zoneName ? entry.zoneName === zoneName || entry.name === zoneName : String(entry.ownerUserId) === String(userId)),
  );
  if (!zone) throw new ValidationError('No ORP zone found.');
  if (!isStaff && String(zone.ownerUserId) !== String(userId)) throw new ValidationError('You can only remove your own ORP zone.');

  if (connection?.connected) {
    const failures = await removeZones({ guildId, connection, zoneNames: [zone.zoneName] }).catch((error) => [error.message]);
    if (failures.length > 0) log.warn(`ORP zone ${zone.zoneName} stayed in the world: ${failures[0].slice(0, 160)}`);
  }

  state.zones = state.zones.filter((entry) => !(entry.guildId === zone.guildId && entry.zoneName === zone.zoneName));
  await write(state);
  log.info(`ORP zone ${zone.name} removed.`);
  return zone;
}

/** Reads the state of a zone without waiting for the timer loop. */
export function describeOrpZone(zone) {
  return zone ? `${zone.name} at (${zone.x}, ${zone.y}, ${zone.z}) · radius ${zone.radius} m` : 'No zone';
}

/**
 * One pass over every zone: reads who is online, moves the dome to its next
 * step and deletes a zone that stayed offline too long.
 */
export async function runOrpCycle({ rconManager, now = () => Date.now() } = {}) {
  const state = await store.read();
  if (state.zones.length === 0) return { checked: 0, changed: 0, removed: 0 };

  const at = now();
  const onlineCache = new Map();
  let changed = 0;
  let removed = 0;

  for (const zone of [...state.zones]) {
    const connection = rconManager?.connectionFor?.(zone.guildId) ?? null;
    if (!connection?.connected) continue;

    const config = orpConfig(getGuildSettings(zone.guildId));
    if (!config.enabled) continue;

    if (!onlineCache.has(zone.guildId)) {
      try {
        const players = await fetchOnlinePlayers(connection);
        onlineCache.set(zone.guildId, new Set((players ?? []).map((player) => String(player.name).toLowerCase())));
      } catch (error) {
        log.warn(`Could not read the player list: ${error.message}`);
        onlineCache.set(zone.guildId, null);
      }
    }
    const online = onlineCache.get(zone.guildId);
    if (!online) continue;

    const members = orpMemberNames({ guildId: zone.guildId, zone });
    const membersOnline = members.filter((name) => online.has(name.toLowerCase())).length;
    const next = nextOrpState(zone, {
      now: at,
      membersOnline,
      activationMinutes: config.activationMinutes,
      expiresHours: config.expiresHours,
    });

    if (next.expired) {
      const failures = await removeZones({ guildId: zone.guildId, connection, zoneNames: [zone.zoneName] }).catch(() => ['failed']);
      if (failures.length === 0) {
        state.zones = state.zones.filter((entry) => entry !== zone);
        removed += 1;
        log.info(`ORP zone ${zone.name} expired after the offline limit.`);
      }
      continue;
    }

    if (!next.changed) continue;

    const commands = buildOrpStateCommands({ zoneName: zone.zoneName, state: next.state, config });
    const failures = await runZoneCommands({ guildId: zone.guildId, connection, commands });
    if (failures.length > 0) {
      log.warn(`ORP zone ${zone.name} could not change to ${next.state}: ${failures[0].slice(0, 160)}`);
      continue;
    }

    zone.state = next.state;
    zone.offlineSince = next.offlineSince;
    zone.protectedAt = next.protectedAt;
    zone.updatedAt = at;
    changed += 1;
    log.info(`ORP zone ${zone.name}: ${next.state} (${membersOnline} member(s) online).`);
  }

  if (changed > 0 || removed > 0) await write(state);
  return { checked: state.zones.length, changed, removed };
}

/**
 * The in-game trigger. Owners can tell players to type `!orp` in chat; the
 * stock quick-chat phrase "Can I Build Around Here?" also counts when the
 * console sends its phrase key.
 */
export const ORP_TRIGGER_PHRASES = Object.freeze(['Can I Build Around Here?', '!orp', 'orp', 'orp set']);

export function isOrpTrigger(message) {
  const text = String(message ?? '').trim().toLowerCase();
  if (!text) return false;
  return (
    matchesAnyChatPhrase(message, ORP_TRIGGER_PHRASES) ||
    text.includes('build_around_here') ||
    text.includes('build around here')
  );
}

/**
 * Makes the dome for a player who used the in-game trigger. The linked
 * Discord account is found from the gamertag, so no ids are typed.
 */
export async function handleOrpChat({ guildId, connection, gamertag, message, now = () => Date.now() }) {
  if (!isOrpTrigger(message)) return null;
  if (!connection?.connected) return null;
  const config = orpConfig(getGuildSettings(guildId));
  if (!config.enabled) return null;

  const link = getLinkByGamertag(guildId, gamertag);
  if (!link) return { error: 'no link' };
  const team = getTeamForUser(guildId, link.user_id);
  let position = trackedPosition(guildId, gamertag, 120_000);
  if (!position) {
    position = (await playerPose({ connection, gamertag }).catch(() => null))?.position ?? null;
  }
  if (!position) return { error: 'no position' };

  try {
    const zone = await createOrpZone({
      guildId,
      connection,
      userId: link.user_id,
      position,
      config,
      teamId: team?.id ?? null,
      now,
    });
    return { zone };
  } catch (error) {
    return { error: error.message };
  }
}

const PICK_VALUES = {
  radius: [10, 20, 30, 40, 50, 75, 100],
  minDistance: [0, 10, 20, 30, 50],
  activationMinutes: [0, 5, 10, 15, 30, 60],
  expiresHours: [1, 6, 12, 24, 48, 72, 168],
  radiation: [0, 5, 10, 25, 50, 100],
};

const PICK_LABELS = {
  radius: 'Dome radius in metres',
  minDistance: 'Minimum distance between domes in metres',
  activationMinutes: 'Minutes before protection starts',
  expiresHours: 'Hours offline before the dome is deleted',
  radiation: 'Radiation inside the dome',
};

/** Values the settings pickers offer; 0 means off where that makes sense. */
export function orpPickOptions(section) {
  return PICK_VALUES[section] ?? [];
}

export function orpLimitsText(section) {
  return PICK_LABELS[section] ?? 'Pick a value';
}

/** Test helper: the store path. */
export function orpFilePath() {
  return store.path();
}

/** Colour of a state, for embeds. */
export function orpHex(state) {
  const rgb = parseColorList(orpColorWord(state), { max: 1, fallback: 'yellow' })[0];
  return rgbToHex(rgb);
}
