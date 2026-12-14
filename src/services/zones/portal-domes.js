import path from 'node:path';
import { env } from '../../config/env.js';
import { createLogger } from '../../core/logger.js';
import { ValidationError } from '../../core/errors.js';
import { parseColorList, rgbToHex, rgbTuple } from './colors.js';
import { createJsonStore, removeZones, runZoneCommands } from './zone-store.js';

const log = createLogger('portal-domes');

/**
 * Layered ORP / portal domes.
 *
 * Each colour becomes one concentric Sphere at the same centre, with stepped
 * radii. Only the outermost shell carries a chat message, so a player who
 * crosses the dome triggers exactly one enter event.
 */

export const MAX_RINGS = 3;
export const MAX_DOME_NAME = 20;

const portalStore = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'portals.json'),
  key: 'domes',
  label: 'portal-domes',
});

export const readPortals = portalStore.read;
const writePortals = portalStore.write;

export function cleanDomeName(value) {
  const name = String(value ?? '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, MAX_DOME_NAME);
  if (!name) throw new ValidationError('The dome name needs letters or numbers.');
  if (!/^[A-Za-z0-9]/.test(name)) throw new ValidationError('The dome name must start with a letter or number.');
  return name;
}

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

function ringName(name, index) {
  return `dome_${name}_${index + 1}`.slice(0, 48);
}

/**
 * Builds the command list for a layered dome. Pure, so the geometry and the
 * "chat only on the outer shell" rule are testable without a server.
 */
export function buildDomeCommands({
  domeName,
  x,
  y,
  z,
  baseRadius,
  colors = ['cyan'],
  ringStep = 3,
  portal = null,
  enterMessage = null,
  leaveMessage = null,
  zoneSettings = {},
}) {
  const name = cleanDomeName(domeName);
  const radius = Number(baseRadius);
  const step = Number(ringStep);
  if (!Number.isFinite(radius) || radius <= 1) throw new ValidationError('The base radius must be greater than 1 metre.');
  if (!Number.isFinite(step) || step <= 0) throw new ValidationError('The ring step must be greater than 0.');
  if (radius + step * (MAX_RINGS - 1) > 500) throw new ValidationError('The dome is too large. Keep every ring at 500 m or less.');

  const palette = parseColorList(Array.isArray(colors) ? colors.join(',') : colors, { max: MAX_RINGS, fallback: 'white' });
  const allowPvp = zoneSettings.allowPvp ? 1 : 0;
  const allowNpc = zoneSettings.allowNpc ? 1 : 0;
  const radiation = Number(zoneSettings.radiation) || 0;
  const allowBuildingDamage = zoneSettings.allowBuildingDamage ? 1 : 0;
  const allowBuilding = zoneSettings.allowBuilding ? 1 : 0;

  const rings = [];
  const commands = [];

  for (const [index, color] of palette.entries()) {
    const ringRadius = round(radius + step * index);
    const zoneName = ringName(name, index);
    const outer = index === palette.length - 1;

    commands.push(
      `zones.createcustomzone "${zoneName}" (${round(x)},${round(y)},${round(z)}) 0 Sphere ${ringRadius} ${allowPvp} ${allowNpc} ${radiation} ${allowBuildingDamage} ${allowBuilding}`,
      `zones.editcustomzone "${zoneName}" showarea 1`,
      `zones.editcustomzone "${zoneName}" color ${rgbTuple(color)}`,
    );

    if (outer && portal) {
      const enter = cleanDomeMessage(enterMessage ?? portal.enterMessage) ?? `Entering ${name}.`;
      const leave = cleanDomeMessage(leaveMessage ?? portal.leaveMessage) ?? `Leaving ${name}.`;
      commands.push(
        `zones.editcustomzone "${zoneName}" showchatmessage 1`,
        `zones.editcustomzone "${zoneName}" entermessage "${escapeQuotes(enter)} [PORTAL:${name}]"`,
        `zones.editcustomzone "${zoneName}" leavemessage "${escapeQuotes(leave)}"`,
      );
    } else {
      commands.push(`zones.editcustomzone "${zoneName}" showchatmessage 0`);
    }

    rings.push({ zoneName, radius: ringRadius, color: rgbToHex(color), outer });
  }

  return { name, rings, commands, radius, spacing: step };
}

function escapeQuotes(value) {
  return String(value).replaceAll('"', "'");
}

/** Staff text for a dome, without any old portal marker, cut to 80 characters. */
export function cleanDomeMessage(value) {
  return (
    String(value ?? '')
      .replace(/\[PORTAL:[^\]]*\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || null
  );
}

/** The enter and leave text for a dome, with {name} filled in. */
export function domeMessages(dome) {
  const name = String(dome?.name ?? '');
  const fill = (value, fallback) => {
    const text = cleanDomeMessage(value) ?? '';
    return (text || fallback).replaceAll('{name}', name);
  };
  return {
    enter: fill(dome?.messages?.enter ?? dome?.portal?.enterMessage, `Entering ${name}.`),
    leave: fill(dome?.messages?.leave ?? dome?.portal?.leaveMessage, `Leaving ${name}.`),
  };
}

const runCommands = runZoneCommands;
const deleteRings = removeZones;

/**
 * Creates a dome with 1-3 colored shells at one centre.
 * `portal` adds a destination and the `[PORTAL:name]` enter message on the outer
 * shell only. A dome without a portal is a plain ORP visual.
 */
export async function createLayeredDome({
  guildId,
  connection,
  domeName,
  x,
  y,
  z,
  baseRadius,
  colors = ['cyan'],
  ringStep = 3,
  zoneSettings = {},
  portal = null,
  enterMessage = null,
  leaveMessage = null,
  now = () => Date.now(),
}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const state = await readPortals();
  const name = cleanDomeName(domeName);
  if (state.domes.some((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase())) {
    throw new ValidationError(`A dome named **${name}** already exists. Delete it first.`);
  }

  const messages = {
    enter: cleanDomeMessage(enterMessage ?? portal?.enterMessage) ?? `Entering ${name}.`,
    leave: cleanDomeMessage(leaveMessage ?? portal?.leaveMessage) ?? `Leaving ${name}.`,
  };
  const plan = buildDomeCommands({
    domeName: name,
    x,
    y,
    z,
    baseRadius,
    colors,
    ringStep,
    portal,
    enterMessage: messages.enter,
    leaveMessage: messages.leave,
    zoneSettings,
  });
  const failures = await runCommands({ guildId, connection, commands: plan.commands });
  if (failures.length > 0) {
    await deleteRings({ guildId, connection, zoneNames: plan.rings.map((ring) => ring.zoneName) }).catch(() => null);
    throw new ValidationError(`The server refused the dome: ${failures[0].slice(0, 300)}`);
  }

  const entry = {
    name: plan.name,
    guildId: String(guildId),
    center: { x: Number(x), y: Number(y), z: Number(z) },
    baseRadius: Number(baseRadius),
    ringStep: Number(ringStep),
    colors: plan.rings.map((ring) => ring.color),
    rings: plan.rings,
    messages,
    portal: portal
      ? {
          name: plan.name,
          enterMessage: messages.enter,
          leaveMessage: messages.leave,
          destination: { x: Number(portal.destination.x), y: Number(portal.destination.y), z: Number(portal.destination.z) },
        }
      : null,
    createdAt: now(),
  };

  state.domes.push(entry);
  await writePortals(state);
  log.info(`Created ${entry.rings.length}-ring dome ${entry.name}${entry.portal ? ' (portal)' : ''} in guild ${guildId}.`);
  return entry;
}

/** Single-shell glowing teleporter with a saved destination. */
export async function createPortalDome({
  guildId,
  connection,
  portalName,
  x,
  y,
  z,
  radius,
  color = 'cyan',
  destX,
  destY,
  destZ,
  leaveMessage = null,
}) {
  const destination = { x: Number(destX), y: Number(destY), z: Number(destZ) };
  if (![destination.x, destination.y, destination.z].every(Number.isFinite)) {
    throw new ValidationError('The destination needs three numbers: x, y and z.');
  }

  return createLayeredDome({
    guildId,
    connection,
    domeName: portalName,
    x,
    y,
    z,
    baseRadius: radius,
    colors: [color],
    ringStep: 1,
    portal: {
      name: cleanDomeName(portalName),
      enterMessage: `[PORTAL:${cleanDomeName(portalName)}]`,
      leaveMessage: leaveMessage ?? `Leaving ${cleanDomeName(portalName)}.`,
      destination,
    },
  });
}

/**
 * Saves a portal destination for an existing dome and turns the outer shell into
 * a portal. The rings do not move, so it must be called after the dome exists.
 */
export async function setDomeDestination({ guildId, connection, domeName, x, y, z }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const state = await readPortals();
  const name = cleanDomeName(domeName);
  const index = state.domes.findIndex((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase());
  if (index === -1) throw new ValidationError(`There is no dome named **${name}**.`);

  const entry = state.domes[index];
  const outer = [...(entry.rings ?? [])].sort((a, b) => Number(b.radius) - Number(a.radius))[0];
  if (!outer?.zoneName) throw new ValidationError('That dome has no shells to use as a portal.');

  const destination = { x: round(x), y: round(y), z: round(z) };
  if (![destination.x, destination.y, destination.z].every(Number.isFinite)) {
    throw new ValidationError('The destination needs three numbers.');
  }

  const messages = domeMessages(entry);
  const failures = await runCommands({
    guildId,
    connection,
    commands: [
      `zones.editcustomzone "${outer.zoneName}" showchatmessage 1`,
      `zones.editcustomzone "${outer.zoneName}" entermessage "${escapeQuotes(messages.enter)} [PORTAL:${name}]"`,
      `zones.editcustomzone "${outer.zoneName}" leavemessage "${escapeQuotes(messages.leave)}"`,
    ],
  });
  if (failures.length > 0) throw new ValidationError(`The server refused the portal: ${failures[0].slice(0, 300)}`);

  entry.messages = messages;
  entry.portal = { name, enterMessage: messages.enter, leaveMessage: messages.leave, destination };
  await writePortals(state);
  log.info(`Set portal destination for dome ${entry.name} to (${destination.x}, ${destination.y}, ${destination.z}).`);
  return entry;
}

/** Saves staff text and writes it to the outer shell straight away. */
export async function setDomeMessages({ guildId, connection, domeName, enterText = null, leaveText = null }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const state = await readPortals();
  const name = cleanDomeName(domeName);
  const index = state.domes.findIndex((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase());
  if (index === -1) throw new ValidationError(`There is no dome named **${name}**.`);

  const entry = state.domes[index];
  const outer = [...(entry.rings ?? [])].sort((a, b) => Number(b.radius) - Number(a.radius))[0];
  if (!outer?.zoneName) throw new ValidationError('That dome has no shells to use as a portal.');

  const messages = {
    enter: cleanDomeMessage(enterText) ?? `Entering ${name}.`,
    leave: cleanDomeMessage(leaveText) ?? `Leaving ${name}.`,
  };
  const failures = await runCommands({
    guildId,
    connection,
    commands: [
      `zones.editcustomzone "${outer.zoneName}" showchatmessage 1`,
      `zones.editcustomzone "${outer.zoneName}" entermessage "${escapeQuotes(messages.enter)} [PORTAL:${name}]"`,
      `zones.editcustomzone "${outer.zoneName}" leavemessage "${escapeQuotes(messages.leave)}"`,
    ],
  });
  if (failures.length > 0) throw new ValidationError(`The server refused the messages: ${failures[0].slice(0, 200)}`);

  entry.messages = messages;
  entry.portal = {
    name,
    enterMessage: messages.enter,
    leaveMessage: messages.leave,
    destination: entry.portal?.destination ?? null,
  };
  await writePortals(state);
  log.info(`Dome ${entry.name} messages updated.`);
  return entry;
}

export async function deleteDome({ guildId, connection, domeName }) {
  const state = await readPortals();
  const name = cleanDomeName(domeName);
  const index = state.domes.findIndex((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase());
  if (index === -1) throw new ValidationError(`There is no dome named **${name}**.`);

  const entry = state.domes[index];
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected. The dome stays saved and can be deleted later.');

  const failures = await deleteRings({ guildId, connection, zoneNames: (entry.rings ?? []).map((ring) => ring.zoneName) });
  if (failures.length > 0) {
    throw new ValidationError(`Some rings were not deleted (${failures[0].slice(0, 200)}). The dome stays saved; try again.`);
  }

  state.domes.splice(index, 1);
  await writePortals(state);
  return entry;
}

export async function listDomes({ guildId = null } = {}) {
  const state = await readPortals();
  return state.domes.filter((entry) => guildId == null || String(entry.guildId) === String(guildId));
}

export async function findDome({ guildId, domeName }) {
  const name = String(domeName ?? '').toLowerCase();
  return (await listDomes({ guildId })).find((entry) => entry.name.toLowerCase() === name) ?? null;
}

export async function findPortal({ guildId, portalName }) {
  const name = String(portalName ?? '').toLowerCase();
  return (await listDomes({ guildId })).find((entry) => entry.portal && entry.name.toLowerCase() === name) ?? null;
}

/**
 * Console teleport syntax, settled on the community-server wiki form:
 * `global.teleportpos (x,y,z) "player ID"` (position first).
 * One form only, so booth, portal and TP home never disagree.
 */
export function buildTeleportCommand({ gamertag, x, y, z }) {
  const player = String(gamertag ?? '').replaceAll('"', "'").trim();
  if (!player) throw new ValidationError('A player name is needed for the teleport.');
  return `global.teleportpos (${round(x)},${round(y)},${round(z)}) "${player}"`;
}

/**
 * Handles a `[PORTAL:name]` chat line: finds the portal and moves the speaker.
 */
export async function teleportThroughPortal({ guildId, connection, portalName, gamertag }) {
  if (!gamertag) throw new ValidationError('The portal message did not include a player name.');
  const dome = await findPortal({ guildId, portalName });
  if (!dome?.portal) return { moved: false, reason: 'unknown-portal' };
  if (!dome.portal.destination) return { moved: false, reason: 'no-destination' };
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected.');

  const { x, y, z } = dome.portal.destination;
  const command = buildTeleportCommand({ gamertag, x, y, z });
  const [failure] = await runZoneCommands({ guildId, connection, commands: [command], stopAfter: 1 });
  if (failure) {
    log.warn(`Portal ${dome.name} teleport ${gamertag} failed: ${command} -> ${String(failure).slice(0, 200)}`);
    throw new ValidationError(`The server refused the teleport: ${failure}`);
  }
  return { moved: true, command };
}

export function portalsFilePath() {
  return portalStore.path();
}
