import fs from 'node:fs';
import path from 'node:path';
import { env } from '../../config/env.js';
import { createLogger } from '../../core/logger.js';
import { ValidationError } from '../../core/errors.js';
import { parsePosition } from '../rcon/parser.js';
import { getLinkByGamertag } from '../../db/repositories/links.js';
import { getGuildSettings } from '../../db/repositories/guilds.js';
import { provideKit } from '../kit-service.js';
import { fetchOnlinePlayers } from '../link-service.js';
import { playerPose } from '../player-pose.js';
import { trackedPosition } from '../position-tracker.js';
import { parseColor, parseColorList, rgbToHex, rgbTuple } from './colors.js';
import { buildTeleportCommand } from './portal-domes.js';
import { queueZoneCommand, zoneReplyText } from './zone-queue.js';
import { createJsonStore, runZoneCommands } from './zone-store.js';
import { enterTheBooth } from '../the-booth-service.js';

const log = createLogger('box-booths');

/**
 * Box booths: glowing wall-to-wall rooms made from one Box custom zone.
 *
 * Rust building tiles are 3 m. The box centre is lifted by half its height so
 * the floor of the glow sits on the foundation, not through it. One booth is
 * one zone, which keeps it well under the console's five-zone local limit.
 */

export const TILE_METERS = 3;
export const MAX_TILES = 20;
export const MAX_BOOTH_NAME = 20;
const ACTIONS = new Set(['teleport', 'kit', 'queue']);

function boothsFile() {
  // BOOTHS_FILE lets the smoke test use a temp file instead of the live data.
  if (process.env.BOOTHS_FILE) return path.resolve(process.env.BOOTHS_FILE);
  return path.join(path.dirname(path.resolve(env.databasePath)), 'booths.json');
}

const boothStore = createJsonStore({ file: boothsFile, key: 'booths', label: 'box-booths' });

export const readBooths = boothStore.read;
const writeBooths = boothStore.write;

export function cleanBoothName(value) {
  const name = String(value ?? '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, MAX_BOOTH_NAME);
  if (!name) throw new ValidationError('The booth name needs letters or numbers.');
  if (!/^[A-Za-z0-9]/.test(name)) throw new ValidationError('The booth name must start with a letter or number.');
  return name;
}

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

function escapeQuotes(value) {
  return String(value).replaceAll('"', "'");
}

/** Staff text for a booth, without any old marker, cut to 80 characters. */
export function cleanBoothMessage(value) {
  return (
    String(value ?? '')
      .replace(/\[BOOTH(?:_LEAVE|_BACK)?:[^\]]*\]/gi, '')
      // Old hidden-marker colour tags stay out of chat.
      .replace(/<#[0-9a-f]{6}>/gi, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || null
  );
}

/** The enter and leave text for a booth, with {name} filled in. */
export function boothMessages(booth) {
  const name = String(booth?.name ?? '');
  const fill = (value, fallback) => {
    const text = cleanBoothMessage(value) ?? '';
    return (text || fallback).replaceAll('{name}', name);
  };
  return {
    enter: fill(booth?.enterText, `Welcome to ${name}`),
    leave: fill(booth?.leaveText, `You left ${name}`),
  };
}

/**
 * Zone rules a booth can carry. Every one is a console setting that was checked
 * on the live server: allowpvpdamage, allownpcdamage, radiationdamage,
 * allowbuildingdamage and allowbuilding.
 */
export function normaliseBoothRules(input = {}, fallback = {}) {
  const pick = (key, base) => {
    const value = input?.[key];
    return value === undefined || value === null ? Boolean(base?.[key]) : Boolean(value);
  };
  const raw = input?.radiation;
  const radiation = raw === undefined || raw === null ? Number(fallback?.radiation) || 0 : Number(raw) || 0;
  return {
    pvp: pick('pvp', fallback),
    npc: pick('npc', fallback),
    buildingDamage: pick('buildingDamage', fallback),
    building: pick('building', fallback),
    // Radiation is a number per server tick. 0 turns it off. The console applies
    // it to this zone only, so a booth next to it stays clear.
    radiation: Math.min(1000, Math.max(0, Math.round(radiation))),
  };
}

/** The five create flags, in console order. */
export function boothRuleFlags(rules = {}) {
  const clean = normaliseBoothRules(rules);
  return `${clean.pvp ? 1 : 0} ${clean.npc ? 1 : 0} ${clean.radiation} ${clean.buildingDamage ? 1 : 0} ${clean.building ? 1 : 0}`;
}

/** Edit commands that apply one rule set to an existing booth zone. */
export function boothRuleCommands(zoneName, rules = {}) {
  const clean = normaliseBoothRules(rules);
  return [
    `zones.editcustomzone "${zoneName}" allowpvpdamage ${clean.pvp ? 1 : 0}`,
    `zones.editcustomzone "${zoneName}" allownpcdamage ${clean.npc ? 1 : 0}`,
    `zones.editcustomzone "${zoneName}" radiationdamage ${clean.radiation}`,
    `zones.editcustomzone "${zoneName}" allowbuildingdamage ${clean.buildingDamage ? 1 : 0}`,
    `zones.editcustomzone "${zoneName}" allowbuilding ${clean.building ? 1 : 0}`,
  ];
}

function tiles(value, label) {
  const number = Math.trunc(Number(value));
  if (!Number.isFinite(number) || number < 1 || number > MAX_TILES) {
    throw new ValidationError(`${label} must be 1 to ${MAX_TILES} tiles.`);
  }
  return number;
}

/** Rounds to the closest 90° step, matching how foundation squares line up. */
export function snapYaw(degrees, snap = true) {
  const value = Number(degrees);
  if (!Number.isFinite(value)) return 0;
  if (!snap) return round(value);
  return Math.round(value / 90) * 90;
}

/**
 * Geometry for a booth. `playerY` is the floor the admin stands on; the box is
 * lifted by half its height so its bottom edge is on that floor.
 * Pure, so the maths is tested without a server.
 */
export function boothGeometry({
  playerX,
  playerY,
  playerZ,
  widthTiles = 1,
  depthTiles = 1,
  heightTiles = 1,
  yawDegrees = 0,
  snap = true,
  sizeMetres = null,
}) {
  // Exact metres win over tiles: a built room is narrower inside than its
  // foundation, so 2.7 m can fit where 3 m cannot.
  const exact = sizeMetres ? parseMetres(sizeMetres) : null;
  const width = tiles(widthTiles, 'Width');
  const depth = tiles(depthTiles, 'Depth');
  const height = tiles(heightTiles, 'Height');
  const sizeX = exact ? exact.sizeX : width * TILE_METERS;
  const sizeY = exact ? exact.sizeY : height * TILE_METERS;
  const sizeZ = exact ? exact.sizeZ : depth * TILE_METERS;
  const centerY = round(Number(playerY) + sizeY / 2);

  return {
    x: round(playerX),
    y: centerY,
    z: round(playerZ),
    floorY: round(playerY),
    yaw: snapYaw(yawDegrees, snap),
    sizeX,
    sizeY,
    sizeZ,
    widthTiles: round(sizeX / TILE_METERS),
    depthTiles: round(sizeZ / TILE_METERS),
    heightTiles: round(sizeY / TILE_METERS),
  };
}

function normaliseAction(actionType, actionData) {
  const type = String(actionType ?? 'queue').toLowerCase();
  if (!ACTIONS.has(type)) throw new ValidationError('Action must be teleport, kit or queue.');

  if (type === 'teleport') {
    const destination = parsePosition(actionData);
    if (!destination) throw new ValidationError('Teleport needs coordinates in data, for example `500,35,900`.');
    return { actionType: type, actionData: `${destination.x},${destination.y},${destination.z}` };
  }

  if (type === 'kit') {
    const kit = String(actionData ?? '').trim();
    if (!kit) throw new ValidationError('Kit needs the kit name in data, for example `starter`.');
    return { actionType: type, actionData: kit.slice(0, 60) };
  }

  return { actionType: 'queue', actionData: String(actionData ?? '').trim().slice(0, 60) || null };
}

/**
 * Commands for one booth. Confirmed console syntax:
 * create takes `Box (x,y,z)`, and color takes `(R,G,B)`.
 */
export function buildBoothCommands({
  boothName,
  playerX,
  playerY,
  playerZ,
  yawDegrees = 0,
  widthTiles = 1,
  depthTiles = 1,
  heightTiles = 1,
  color = 'cyan',
  actionType = 'queue',
  actionData = null,
  enterText = null,
  leaveText = null,
  snap = true,
  sizeMetres = null,
  rules = {},
}) {
  const name = cleanBoothName(boothName);
  const messages = boothMessages({ name, enterText, leaveText });
  const geometry = boothGeometry({ playerX, playerY, playerZ, widthTiles, depthTiles, heightTiles, yawDegrees, snap, sizeMetres });
  const action = normaliseAction(actionType, actionData);
  const rgb = parseColorList(Array.isArray(color) ? color.join(',') : color, { max: 1, fallback: 'cyan' })[0];
  const zoneName = `booth_${name}`.slice(0, 48);

  const commands = [
    `zones.createcustomzone "${zoneName}" (${geometry.x},${geometry.y},${geometry.z}) ${geometry.yaw} Box (${geometry.sizeX},${geometry.sizeY},${geometry.sizeZ}) ${boothRuleFlags(rules)}`,
    `zones.editcustomzone "${zoneName}" showarea 1`,
    `zones.editcustomzone "${zoneName}" color ${rgbTuple(rgb)}`,
    `zones.editcustomzone "${zoneName}" showchatmessage 1`,
    // No trigger marker in the text. The bot watches player positions instead,
    // so players read only the words staff typed.
    `zones.editcustomzone "${zoneName}" entermessage "${escapeQuotes(messages.enter)}"`,
    `zones.editcustomzone "${zoneName}" leavemessage "${escapeQuotes(messages.leave)}"`,
  ];

  return {
    name,
    zoneName,
    geometry: { ...geometry, ...action },
    color: rgbToHex(rgb),
    command: commands[0],
    commands,
  };
}

/** The teleport target a player reaches on entry, or null when there is none. */
export function boothDestination(booth) {
  if (!booth) return null;
  if (booth.teleportData) return String(booth.teleportData);
  // Older rows kept the target in actionData only when the booth had no kit.
  if (booth.actionType === 'teleport' && booth.actionData) return String(booth.actionData);
  return null;
}

/**
 * Reads a size in metres, such as `2.7x2.7x3`. A room's inside is smaller
 * than its 3 m foundation because the walls take space, so metre sizes with
 * decimals let the glow sit inside a built room.
 */
export function parseMetres(value, label = 'Size') {
  const match = String(value ?? '')
    .trim()
    .match(/^(\d{1,2}(?:\.\d{1,2})?)\s*[x×]\s*(\d{1,2}(?:\.\d{1,2})?)\s*[x×]\s*(\d{1,2}(?:\.\d{1,2})?)$/i);
  if (!match) throw new ValidationError(`${label} must look like 2.7x2.7x3: width x depth x height in metres.`);
  // Same order as the tile option: width, then depth, then height.
  const [sizeX, sizeZ, sizeY] = [match[1], match[2], match[3]].map((part) => Math.round(Number(part) * 100) / 100);
  if (![sizeX, sizeY, sizeZ].every((size) => Number.isFinite(size) && size >= 0.5 && size <= 60)) {
    throw new ValidationError('Each size must be between 0.5 and 60 m.');
  }
  return { sizeX, sizeY, sizeZ };
}

/**
 * The return box: a second Box zone at the far end. A player who steps into it
 * is sent back to the booth, so one booth works in both directions.
 */
export function buildReturnBoxCommands({
  boothName,
  playerX,
  playerY,
  playerZ,
  yawDegrees = 0,
  widthTiles = 1,
  depthTiles = 1,
  heightTiles = 1,
  color = 'cyan',
  enterText = null,
  snap = true,
}) {
  const name = cleanBoothName(boothName);
  const geometry = boothGeometry({ playerX, playerY, playerZ, widthTiles, depthTiles, heightTiles, yawDegrees, snap });
  const rgb = parseColorList(Array.isArray(color) ? color.join(',') : color, { max: 1, fallback: 'cyan' })[0];
  const zoneName = `booth_${name}_back`.slice(0, 48);
  const enter = (cleanBoothMessage(enterText) ?? `Back to ${name}`).replaceAll('{name}', name);

  const commands = [
    `zones.createcustomzone "${zoneName}" (${geometry.x},${geometry.y},${geometry.z}) ${geometry.yaw} Box (${geometry.sizeX},${geometry.sizeY},${geometry.sizeZ}) 0 0 0 0 0`,
    `zones.editcustomzone "${zoneName}" showarea 1`,
    `zones.editcustomzone "${zoneName}" color ${rgbTuple(rgb)}`,
    `zones.editcustomzone "${zoneName}" showchatmessage 1`,
    `zones.editcustomzone "${zoneName}" entermessage "${escapeQuotes(enter)}"`,
  ];

  return { name, zoneName, geometry, color: rgbToHex(rgb), enter, commands };
}

const runCommands = runZoneCommands;

export async function createBoxBooth({
  guildId,
  connection,
  boothName,
  playerX,
  playerY,
  playerZ,
  yawDegrees = 0,
  widthTiles = 1,
  depthTiles = 1,
  heightTiles = 1,
  color = 'cyan',
  actionType = 'queue',
  actionData = null,
  kitName = null,
  teleport = false,
  enterText = null,
  leaveText = null,
  snap = true,
  sizeMetres = null,
  rules = {},
  now = () => Date.now(),
}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const existingIndex = state.booths.findIndex(
    (entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase(),
  );
  if (existingIndex !== -1) {
    const existing = state.booths[existingIndex];
    // A server restart removes custom zones. When the saved zone is gone, the
    // row is stale: replace it instead of blocking the name and leaving a
    // second, doubled booth to be made under a new name.
    const stillThere = await zoneStillExists(connection, existing.zoneName);
    if (stillThere) throw new ValidationError(`A booth named **${name}** already exists. Delete it first, or nudge it into place.`);
    state.booths.splice(existingIndex, 1);
    log.warn(`Booth ${name} was missing from the console; its stale row was replaced.`);
  }

  // A failed create can leave the zone behind. Two zones with the same name
  // look like one doubled glow box, so clear it before the new box goes down.
  const zoneName = `booth_${name}`.slice(0, 48);
  if (await zoneStillExists(connection, zoneName)) {
    const left = await runCommands({ guildId, connection, commands: [`zones.deletecustomzone "${zoneName}"`], stopAfter: 1 });
    if (left.length > 0) log.warn(`Old booth zone ${zoneName} could not be cleared: ${left[0].slice(0, 200)}`);
  }

  // A booth can hold a kit and a teleport at the same time. The destination is
  // added later with the Gather POS button.
  const kit = String(kitName ?? '').trim().slice(0, 60) || null;
  const wantsTeleport = Boolean(teleport);
  const resolvedType = kit && wantsTeleport ? 'both' : kit ? 'kit' : wantsTeleport ? 'teleport' : 'queue';

  const plan = buildBoothCommands({
    boothName: name,
    playerX,
    playerY,
    playerZ,
    yawDegrees,
    widthTiles,
    depthTiles,
    heightTiles,
    color,
    actionType: kit || wantsTeleport ? 'queue' : actionType,
    actionData: kit || wantsTeleport ? null : actionData,
    enterText,
    leaveText,
    snap,
    sizeMetres,
    rules,
  });

  const failures = await runCommands({ guildId, connection, commands: plan.commands });
  if (failures.length > 0) {
    await queueZoneCommand(guildId, connection, `zones.deletecustomzone "${plan.zoneName}"`).catch(() => null);
    throw new ValidationError(`The server refused the booth: ${failures[0].slice(0, 300)}`);
  }

  const entry = {
    name: plan.name,
    guildId: String(guildId),
    zoneName: plan.zoneName,
    x: plan.geometry.x,
    y: plan.geometry.y,
    z: plan.geometry.z,
    floorY: plan.geometry.floorY,
    yaw: plan.geometry.yaw,
    sizeX: plan.geometry.sizeX,
    sizeY: plan.geometry.sizeY,
    sizeZ: plan.geometry.sizeZ,
    widthTiles: plan.geometry.widthTiles,
    depthTiles: plan.geometry.depthTiles,
    heightTiles: plan.geometry.heightTiles,
    color: plan.color,
    actionType: kit || wantsTeleport ? resolvedType : plan.geometry.actionType,
    actionData: kit ?? plan.geometry.actionData ?? null,
    kitName: kit,
    teleportData: null,
    enterText: cleanBoothMessage(enterText),
    leaveText: cleanBoothMessage(leaveText),
    rules: normaliseBoothRules(rules),
    createdAt: now(),
  };

  state.booths.push(entry);
  await writeBooths(state);
  log.info(`Created booth ${entry.name} (${entry.sizeX}x${entry.sizeY}x${entry.sizeZ} m) in guild ${guildId}.`);
  return entry;
}

/** Renames the kit on every booth of this guild, so entry keeps giving a kit. */
export async function renameBoothKit({ guildId, from, to }) {
  const oldName = String(from ?? '').toLowerCase();
  const state = await readBooths();
  let changed = 0;
  for (const booth of state.booths) {
    if (String(booth.guildId) !== String(guildId)) continue;
    // Change only the fields that name this kit; do not invent a kit name.
    let touched = false;
    if (String(booth.kitName ?? '').toLowerCase() === oldName) {
      booth.kitName = to;
      touched = true;
    }
    if (booth.actionType === 'kit' && String(booth.actionData ?? '').toLowerCase() === oldName) {
      booth.actionData = to;
      touched = true;
    }
    if (!touched) continue;
    changed += 1;
  }
  if (changed > 0) await writeBooths(state);
  return changed;
}

export async function findBooth({ guildId, boothName }) {
  const name = String(boothName ?? '').toLowerCase();
  return (await readBooths()).booths.find((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name) ?? null;
}

export async function listBooths({ guildId } = {}) {
  return (await readBooths()).booths.filter((entry) => guildId == null || String(entry.guildId) === String(guildId));
}

/** True when the console still lists the zone. A lost zone must not block a row forever. */
async function zoneStillExists(connection, zoneName) {
  const reply = await connection.request('zones.listcustomzones', 6000).catch(() => null);
  if (reply == null) return true;
  return String(reply).includes(`[${zoneName}]`);
}

export async function deleteBoxBooth({ guildId, connection, boothName }) {
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const index = state.booths.findIndex((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase());
  if (index === -1) throw new ValidationError(`There is no booth named **${name}**.`);

  const entry = state.booths[index];
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected. The booth stays saved and can be deleted later.');

  const zones = [entry.returnBox?.zoneName, entry.zoneName].filter(Boolean);
  const failures = await runCommands({
    guildId,
    connection,
    commands: zones.map((zone) => `zones.deletecustomzone "${zone}"`),
  });
  if (failures.length > 0) {
    // Check both zones: a glow left behind is worse than a row that stays.
    for (const zone of zones) {
      if (await zoneStillExists(connection, zone)) {
        throw new ValidationError(`The booth was not deleted: zone ${zone} is still on the server.`);
      }
    }
    log.warn(`Booth ${entry.name} was already missing from the console; its row was cleared.`);
  }

  state.booths.splice(index, 1);
  await writeBooths(state);
  occupancy.delete(`${guildId}:${entry.name.toLowerCase()}`);
  log.info(`Deleted booth ${entry.name}.`);
  return entry;
}

/**
 * Points the booth at a new teleport destination and switches its action to
 * teleport, so the next player who steps in is moved there.
 */
export async function setBoothDestination({ guildId, connection, boothName, x, y, z }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  const point = { x: Number(x), y: Number(y), z: Number(z) };
  if (![point.x, point.y, point.z].every(Number.isFinite)) {
    throw new ValidationError('The destination needs three numbers.');
  }
  // A destination inside the box teleports players to where they already are,
  // so it looks broken. Staff must stand at the arrival spot instead.
  if (pointInBooth(entry, point, 0.5)) {
    throw new ValidationError(
      'That spot is inside the booth. Stand where players should arrive, away from the booth, then press **Gather POS here** again.',
    );
  }
  // An arrival point inside the return box would bounce a player straight back.
  if (entry.returnBox && pointInBooth(entry.returnBox, point, 0.5)) {
    throw new ValidationError(
      'That spot is inside the return box, so players would bounce straight back. Pick an arrival point away from the return box.',
    );
  }

  const destination = `${Math.round(point.x * 100) / 100},${Math.round(point.y * 100) / 100},${Math.round(point.z * 100) / 100}`;
  entry.teleportData = destination;
  entry.actionData = destination;
  entry.actionType = entry.kitName ? 'both' : 'teleport';
  await writeBooths(state);

  // Older booths may still carry a marker. Rewrite both lines so players read
  // only the words.
  await refreshBoothMessages({ guildId, connection, booth: entry });

  log.info(`Booth ${entry.name} destination set to ${destination}.`);
  return entry;
}

/** Writes the clean enter and leave text (no marker) to the zone. */
export async function refreshBoothMessages({ guildId, connection, booth }) {
  if (!connection?.connected) return null;
  const messages = boothMessages(booth);
  return runCommands({
    guildId,
    connection,
    commands: [
      `zones.editcustomzone "${booth.zoneName}" entermessage "${escapeQuotes(messages.enter)}"`,
      `zones.editcustomzone "${booth.zoneName}" leavemessage "${escapeQuotes(messages.leave)}"`,
    ],
  }).catch(() => null);
}

/** Saves staff text and writes it to the booth zone straight away. */
export async function setBoothMessages({ guildId, connection, boothName, enterText = null, leaveText = null }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  entry.enterText = cleanBoothMessage(enterText);
  entry.leaveText = cleanBoothMessage(leaveText);
  await writeBooths(state);

  const failures = await refreshBoothMessages({ guildId, connection, booth: entry });
  if (Array.isArray(failures) && failures.length > 0) {
    throw new ValidationError(`The server refused the messages: ${failures[0].slice(0, 200)}`);
  }
  log.info(`Booth ${entry.name} messages updated.`);
  return entry;
}

/**
 * Moves the booth box to the staff member's live position. The box keeps its
 * size and yaw, and the floor stays under their feet.
 */
export async function moveBoxBoothHere({ guildId, connection, boothName, playerX, playerY, playerZ }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  const point = { x: round(playerX), y: round(Number(playerY) + Number(entry.sizeY) / 2), z: round(playerZ) };
  if (![point.x, point.y, point.z].every(Number.isFinite)) {
    throw new ValidationError('The server did not report your position.');
  }

  const failures = await runCommands({
    guildId,
    connection,
    commands: [`zones.editcustomzone "${entry.zoneName}" position (${point.x},${point.y},${point.z})`],
  });
  if (failures.length > 0) throw new ValidationError(`The booth was not moved: ${failures[0].slice(0, 200)}`);

  Object.assign(entry, { ...point, floorY: round(playerY) });
  await writeBooths(state);
  log.info(`Booth ${entry.name} moved to ${point.x},${point.y},${point.z}.`);
  return entry;
}

/** Removes a booth's teleport target and keeps its kit, if it has one. */
export async function clearBoothDestination({ guildId, connection, boothName }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  entry.teleportData = null;
  entry.actionData = entry.kitName ?? null;
  entry.actionType = entry.kitName ? 'kit' : 'queue';
  await writeBooths(state);
  log.info(`Booth ${entry.name} teleport target cleared.`);
  return entry;
}

/**
 * Places the return box at the staff member's live position. A player who steps
 * into it is sent back to the booth, so the pair works both ways.
 */
export async function placeReturnBoxHere({
  guildId,
  connection,
  boothName,
  playerX,
  playerY,
  playerZ,
  yawDegrees = 0,
  color = 'cyan',
  widthTiles = 1,
  depthTiles = 1,
  heightTiles = 1,
  enterText = null,
}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  const plan = buildReturnBoxCommands({
    boothName: name,
    playerX,
    playerY,
    playerZ,
    yawDegrees,
    widthTiles,
    depthTiles,
    heightTiles,
    color,
    enterText,
  });

  // A box on the arrival point would send players straight back, so refuse it.
  const destination = parsePosition(boothDestination(entry));
  if (destination && pointInBooth(plan.geometry, destination, 0.5)) {
    throw new ValidationError(
      'That spot is where players arrive. Stand where players should return from, away from the arrival point, then press again.',
    );
  }

  // Clear a leftover box first, so a failed create cannot leave two glows.
  await queueZoneCommand(guildId, connection, `zones.deletecustomzone "${plan.zoneName}"`).catch(() => null);
  const failures = await runCommands({ guildId, connection, commands: plan.commands });
  if (failures.length > 0) {
    await queueZoneCommand(guildId, connection, `zones.deletecustomzone "${plan.zoneName}"`).catch(() => null);
    throw new ValidationError(`The server refused the return box: ${failures[0].slice(0, 300)}`);
  }

  entry.returnBox = {
    zoneName: plan.zoneName,
    x: plan.geometry.x,
    y: plan.geometry.y,
    z: plan.geometry.z,
    floorY: plan.geometry.floorY,
    yaw: plan.geometry.yaw,
    sizeX: plan.geometry.sizeX,
    sizeY: plan.geometry.sizeY,
    sizeZ: plan.geometry.sizeZ,
    widthTiles: plan.geometry.widthTiles,
    depthTiles: plan.geometry.depthTiles,
    heightTiles: plan.geometry.heightTiles,
    color: plan.color,
    enterText: cleanBoothMessage(enterText),
  };
  await writeBooths(state);
  log.info(`Booth ${entry.name} return box at ${plan.geometry.x},${plan.geometry.y},${plan.geometry.z}.`);
  return entry;
}

/** Changes the glow colour and the box size on the console and in the file. */
export async function setBoothStyle({ guildId, connection, boothName, color = null, sizeMetres = null }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  const commands = [];
  const next = {};

  if (color) {
    const rgb = parseColor(color);
    commands.push(`zones.editcustomzone "${entry.zoneName}" color ${rgbTuple(rgb)}`);
    next.color = rgbToHex(rgb);
  }

  let geometry = null;
  if (sizeMetres) {
    // Exact metres: the floor stays put and the centre moves with the height.
    const parsed = parseMetres(sizeMetres);
    geometry = {
      x: entry.x,
      y: round(Number(entry.floorY) + parsed.sizeY / 2),
      z: entry.z,
      ...parsed,
    };
  }

  if (geometry) {
    // A taller box keeps its floor, so the centre moves up with the height.
    if (geometry.sizeY !== entry.sizeY) {
      commands.push(`zones.editcustomzone "${entry.zoneName}" position (${geometry.x},${geometry.y},${geometry.z})`);
    }
    commands.push(`zones.editcustomzone "${entry.zoneName}" size (${geometry.sizeX},${geometry.sizeY},${geometry.sizeZ})`);
    Object.assign(next, {
      x: geometry.x,
      y: geometry.y,
      z: geometry.z,
      sizeX: geometry.sizeX,
      sizeY: geometry.sizeY,
      sizeZ: geometry.sizeZ,
      widthTiles: round(geometry.sizeX / TILE_METERS),
      depthTiles: round(geometry.sizeZ / TILE_METERS),
      heightTiles: round(geometry.sizeY / TILE_METERS),
    });
  }

  if (commands.length === 0) throw new ValidationError('Give a colour, a size such as 1x1x1, or both.');

  const failures = await runCommands({ guildId, connection, commands });
  if (failures.length > 0) throw new ValidationError(`The server refused the change: ${failures[0].slice(0, 300)}`);

  Object.assign(entry, next);
  await writeBooths(state);
  log.info(
    `Booth ${entry.name} style updated${color ? ` colour ${entry.color}` : ''}${sizeMetres ? ` size ${entry.sizeX}x${entry.sizeY}x${entry.sizeZ}` : ''}.`,
  );
  return entry;
}

/**
 * Runs the return box: every player inside it goes back to the booth.
 * The guard stops the booth from sending them out again at once.
 */
export async function handleBoothReturn({ guildId, connection, boothName }) {
  const booth = await findBooth({ guildId, boothName });
  if (!booth?.returnBox) return { handled: false, reason: 'no-return-box', entries: [] };

  let { inside } = await playersInsideBooth({ guildId, connection, booth: booth.returnBox });
  if (inside.length === 0) {
    // A player who just stepped in may not show on the first poll.
    await wait(600);
    ({ inside } = await playersInsideBooth({ guildId, connection, booth: booth.returnBox }));
  }

  const entries = [];
  for (const player of inside.slice(0, 5)) {
    if (justTeleported(guildId, booth.name, player.gamertag)) continue;
    const command = buildTeleportCommand({ gamertag: player.gamertag, x: booth.x, y: booth.y, z: booth.z });
    // Set the guard before the console call, or the booth's own enter message
    // can arrive first and send the player back out.
    recentTeleports.set(guardKey(guildId, booth.name, player.gamertag), Date.now());
    const reply = await queueZoneCommand(guildId, connection, command);
    log.info(`Booth ${booth.name} return ${player.gamertag}: ${command} -> ${JSON.stringify(zoneReplyText(reply).slice(0, 200))}`);
    entries.push({ gamertag: player.gamertag, position: player.position, action: 'returned-to-booth' });
  }

  if (entries.length > 0) {
    await recordEntry(guildId, booth.name, {
      handled: true,
      reason: null,
      action: 'returned-to-booth',
      gamertag: entries.map((entry) => entry.gamertag).join(', '),
      position: entries[0].position ?? null,
      source: 'return-box',
      at: Date.now(),
    });
  }

  return { handled: entries.length > 0, reason: entries.length > 0 ? null : 'outside', booth, entries };
}

/**
 * Shifts a booth by small amounts until the glow lines up with the walls.
 * Position and rotation are two console edits; the saved file follows.
 */
/**
 * Metres along the booth's own turn: `forward` is the way the box faces, and
 * `right` is 90 degrees to it. Rust turns clockwise, with 0 along +Z.
 */
export function boothDirectionOffset(yawDegrees, forward = 0, right = 0) {
  const radians = ((Number(yawDegrees) || 0) * Math.PI) / 180;
  return {
    dx: Number(forward) * Math.sin(radians) + Number(right) * Math.cos(radians),
    dz: Number(forward) * Math.cos(radians) - Number(right) * Math.sin(radians),
  };
}

/**
 * Applies the booth rules on the live zone and saves them on the booth row.
 * Every setting is a zone command, so only this booth changes and the zone
 * next to it keeps its own rules.
 */
export async function setBoothRules({ guildId, connection, boothName, rules = {}, now = () => Date.now() }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  const merged = normaliseBoothRules(rules, entry.rules);
  const failures = await runCommands({ guildId, connection, commands: boothRuleCommands(entry.zoneName, merged) });
  if (failures.length > 0) {
    throw new ValidationError(`The server refused the rules: ${failures[0].slice(0, 300)}`);
  }

  entry.rules = merged;
  entry.rulesUpdatedAt = now();
  await writeBooths(state);
  log.info(
    `Booth ${entry.name} rules: pvp ${merged.pvp}, npc ${merged.npc}, building ${merged.building}, building damage ${merged.buildingDamage}, radiation ${merged.radiation}.`,
  );
  return entry;
}

export async function nudgeBoxBooth({ guildId, connection, boothName, dx = 0, dy = 0, dz = 0, dyaw = 0, forward = 0, right = 0 }) {
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const moveY = Number(dy) || 0;
  const turn = Number(dyaw) || 0;
  const sideways = boothDirectionOffset(entry.yaw, forward, right);
  const moveX = (Number(dx) || 0) + sideways.dx;
  const moveZ = (Number(dz) || 0) + sideways.dz;
  if ([moveX, moveY, moveZ, turn].every((value) => value === 0)) {
    throw new ValidationError('Give at least one nudge: x, y, z, yaw, forward or right.');
  }
  if (Math.abs(moveX) > 20 || Math.abs(moveY) > 20 || Math.abs(moveZ) > 20) {
    throw new ValidationError('A nudge moves at most 20 m. Use delete and create for a bigger move.');
  }

  const next = {
    x: round(entry.x + moveX),
    y: round(entry.y + moveY),
    z: round(entry.z + moveZ),
    // The floor moves with a lift, so a later resize keeps the new height.
    floorY: round(entry.floorY + moveY),
    yaw: round(entry.yaw + turn),
  };

  const failures = await runCommands({
    guildId,
    connection,
    commands: [
      `zones.editcustomzone "${entry.zoneName}" position (${next.x},${next.y},${next.z})`,
      `zones.editcustomzone "${entry.zoneName}" rotation ${next.yaw}`,
    ],
  });
  if (failures.length > 0) throw new ValidationError(`The booth was not moved: ${failures[0].slice(0, 200)}`);

  Object.assign(entry, next);
  await writeBooths(state);
  return entry;
}

/** The building grid step: one foundation is 3 m. */
export const BUILD_GRID_METERS = TILE_METERS;

/** Rounds a coordinate to the nearest 3 m grid line, using the guild offset. */
export function snapToGrid(value, offset = 0) {
  const step = BUILD_GRID_METERS;
  return Math.round((Number(value) - Number(offset)) / step) * step + Number(offset);
}

// The world grid is not always at zero. Staff align one booth by hand, then
// press **Use this booth as grid**, and every later snap shares that line.
const gridStore = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(boothsFile())), 'booth-grid.json'),
  key: 'grids',
  label: 'booth-grid',
});

/** The saved grid offset for a guild, in metres on X and Z. */
export async function boothGrid(guildId) {
  const row = (await gridStore.read()).grids.find((entry) => String(entry.guildId) === String(guildId));
  return { x: Number(row?.x) || 0, z: Number(row?.z) || 0 };
}

/**
 * Saves the grid offset from a booth that staff lined up by hand. The booth
 * stays exactly where it is, and other booths snap to the same foundation line.
 */
export async function setBoothGridHere({ guildId, boothName }) {
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);

  const line = (value) => round(((Number(value) % BUILD_GRID_METERS) + BUILD_GRID_METERS) % BUILD_GRID_METERS);
  const gridState = await gridStore.read();
  // The store keeps rows that have a name, so the row label is "grid".
  const offset = { name: 'grid', guildId: String(guildId), x: line(entry.x), z: line(entry.z) };
  const index = gridState.grids.findIndex((row) => String(row.guildId) === String(guildId));
  if (index >= 0) gridState.grids[index] = offset;
  else gridState.grids.push(offset);
  await gridStore.write(gridState);
  log.info(`Booth grid for ${guildId} set to ${offset.x},${offset.z} from ${entry.name}.`);
  return offset;
}

/**
 * Moves the booth centre onto the nearest 3 m grid line on X and Z. Height and
 * yaw stay as they are. `moved: false` means it was already on the grid.
 */
export async function snapBoxBooth({ guildId, connection, boothName, confirm = false }) {
  const state = await readBooths();
  const name = cleanBoothName(boothName);
  const entry = state.booths.find((item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === name.toLowerCase());
  if (!entry) throw new ValidationError(`There is no booth named **${name}**.`);
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  // With no saved line yet, take it from this booth. The first snap then keeps
  // the box where staff put it instead of moving it off the room.
  const saved = (await gridStore.read()).grids.find((row) => String(row.guildId) === String(guildId));
  if (!saved) {
    const offset = await setBoothGridHere({ guildId, boothName });
    return { booth: entry, moved: false, dx: 0, dz: 0, savedGrid: offset };
  }
  const grid = { x: Number(saved.x) || 0, z: Number(saved.z) || 0 };
  const nextX = round(snapToGrid(entry.x, grid.x));
  const nextZ = round(snapToGrid(entry.z, grid.z));
  const dx = round(nextX - entry.x);
  const dz = round(nextZ - entry.z);
  if (nextX === entry.x && nextZ === entry.z) return { booth: entry, moved: false, dx: 0, dz: 0 };

  // A big jump usually means the saved line does not belong to this room.
  if (!confirm && Math.hypot(dx, dz) > 0.9) {
    return { booth: entry, moved: false, dx, dz, needsConfirm: true };
  }

  const failures = await runCommands({
    guildId,
    connection,
    commands: [`zones.editcustomzone "${entry.zoneName}" position (${nextX},${entry.y},${nextZ})`],
  });
  if (failures.length > 0) throw new ValidationError(`The booth was not snapped: ${failures[0].slice(0, 200)}`);

  Object.assign(entry, { x: nextX, z: nextZ });
  await writeBooths(state);
  log.info(`Booth ${entry.name} snapped to ${nextX},${entry.z} (moved ${dx},${dz}).`);
  return { booth: entry, moved: true, dx, dz };
}

// --- Occupancy and entry actions -------------------------------------------
// Live players only, in memory: the console messages say who entered, and a
// restart rebuilds the list from the next enter message.

const occupancy = new Map();
// Kit grants survive a restart: a restart must not hand out the same kit again.
const kitGrants = new Map();
let kitGrantsLoaded = false;

function kitGrantsFile() {
  if (process.env.BOOTH_KITS_FILE) return path.resolve(process.env.BOOTH_KITS_FILE);
  return path.join(path.dirname(path.resolve(env.databasePath)), 'booth-kits.json');
}

function loadKitGrants() {
  if (kitGrantsLoaded) return;
  kitGrantsLoaded = true;
  try {
    const rows = JSON.parse(fs.readFileSync(kitGrantsFile(), 'utf8'))?.grants ?? {};
    const cutoff = Date.now() - KIT_GRANT_COOLDOWN_MS;
    for (const [key, at] of Object.entries(rows)) {
      if (Number(at) > cutoff) kitGrants.set(key, Number(at));
    }
  } catch {
    // No file yet: nothing to remember.
  }
}

function saveKitGrants() {
  try {
    fs.writeFileSync(kitGrantsFile(), JSON.stringify({ grants: Object.fromEntries(kitGrants) }));
  } catch (error) {
    log.warn('Could not save booth kit grants', error);
  }
}
/**
 * Players just sent into a booth must not trigger its teleport again, or the
 * return box would bounce them straight back out. Key: guild:booth:gamertag.
 */
const recentTeleports = new Map();
export const RETURN_GUARD_MS = 12_000;

const guardKey = (guildId, boothName, gamertag) =>
  `${String(guildId)}:${String(boothName).toLowerCase()}:${String(gamertag).toLowerCase()}`;

function justTeleported(guildId, boothName, gamertag) {
  return Date.now() - Number(recentTeleports.get(guardKey(guildId, boothName, gamertag)) ?? 0) < RETURN_GUARD_MS;
}
/** Recent marker lines per guild, newest last. Shown by /dev booth. */
const zoneLines = new Map();
const MAX_ZONE_LINES = 10;

export function recordZoneLine(guildId, text) {
  const key = String(guildId);
  const lines = zoneLines.get(key) ?? [];
  lines.push({ at: Date.now(), text: String(text ?? '').slice(0, 300) });
  while (lines.length > MAX_ZONE_LINES) lines.shift();
  zoneLines.set(key, lines);
}

export function recentZoneLines(guildId, limit = 5) {
  return (zoneLines.get(String(guildId)) ?? []).slice(-limit);
}
/** A booth kit pays once per player per 10 minutes, even after leaving. */
export const KIT_GRANT_COOLDOWN_MS = 10 * 60_000;

const occupancyKey = (guildId, boothName) => `${guildId}:${String(boothName).toLowerCase()}`;

/**
 * Point-in-box test in the booth's own rotated frame. The side margin is small:
 * a player on the step outside the booth must not count as inside. The floor
 * margin is wide, because the feet sit above or below the box centre.
 */
export function pointInBooth(booth, position, margin = 0.3) {
  if (!booth || !position) return false;
  const radians = (-Number(booth.yaw) || 0) * (Math.PI / 180);
  const dx = Number(position.x) - Number(booth.x);
  const dz = Number(position.z) - Number(booth.z);
  const localX = dx * Math.cos(radians) - dz * Math.sin(radians);
  const localZ = dx * Math.sin(radians) + dz * Math.cos(radians);
  const localY = Number(position.y) - Number(booth.y);
  return (
    Math.abs(localX) <= Number(booth.sizeX) / 2 + margin &&
    Math.abs(localZ) <= Number(booth.sizeZ) / 2 + margin &&
    Math.abs(localY) <= Number(booth.sizeY) / 2 + Math.max(margin, 1)
  );
}

export function boothOccupants(guildId, boothName) {
  return [...(occupancy.get(occupancyKey(guildId, boothName))?.values() ?? [])];
}

export function allBoothOccupants(guildId) {
  const result = new Map();
  for (const booth of occupancy.entries()) {
    const [keyGuild, name] = booth[0].split(':');
    if (keyGuild !== String(guildId)) continue;
    result.set(name, [...booth[1].values()]);
  }
  return result;
}

function enter(guildId, boothName, gamertag) {
  const key = occupancyKey(guildId, boothName);
  const set = occupancy.get(key) ?? new Map();
  set.set(String(gamertag).toLowerCase(), String(gamertag));
  occupancy.set(key, set);
  return [...set.values()];
}

function leave(guildId, boothName, gamertag) {
  const key = occupancyKey(guildId, boothName);
  const set = occupancy.get(key);
  if (!set) return [];
  set.delete(String(gamertag).toLowerCase());
  if (set.size === 0) occupancy.delete(key);
  return [...set.values()];
}

let entryWriteChain = Promise.resolve();

/** Saves the attempt on the booth and keeps the last 10 in booths.json. */
async function writeEntry(guildId, boothName, record) {
  const state = await readBooths();
  const booth = state.booths.find(
    (item) => String(item.guildId) === String(guildId) && item.name.toLowerCase() === String(boothName ?? '').toLowerCase(),
  );
  if (!booth) return;
  booth.lastEntry = record;
  booth.entryHistory = [...(booth.entryHistory ?? []), record].slice(-10);
  await writeBooths(state);
}

/** One writer at a time, so two players entering together keep both records. */
function recordEntry(guildId, boothName, record) {
  entryWriteChain = entryWriteChain
    .then(() => writeEntry(guildId, boothName, record))
    .catch((error) => log.warn(`Could not save the last entry for ${boothName}: ${error.message}`));
  return entryWriteChain;
}

/**
 * The enter or leave marker in a zone message, or null.
 * The console names the zone, not the player, so the marker only says which
 * booth changed. The player is found from their live position.
 */
export function parseBoothMarker(value) {
  const match = String(value ?? '').match(/\[(BOOTH_LEAVE|BOOTH_BACK|BOOTH):([A-Za-z0-9_-]{1,20})\]/i);
  if (!match) return null;
  const kind = match[1].toUpperCase();
  return { leaving: kind === 'BOOTH_LEAVE', back: kind === 'BOOTH_BACK', name: match[2] };
}

/** Players the server reports inside the booth right now, with their point. */
async function playersInsideBooth({ guildId, connection, booth, nearOnly = false, memo = null, budget = null }) {
  const players = (await fetchOnlinePlayers(connection).catch(() => null)) ?? [];
  const inside = [];
  const key = (name) => String(name).toLowerCase();

  // One shared memo per watch tick: each player is looked up at most once, and
  // a later booth reuses the same point instead of spending the budget again.
  const remember = (name, position) => {
    if (memo && position) memo.set(key(name), position);
    return position;
  };
  const memorized = (name, maxAgeMs) => {
    const row = memo?.get(key(name));
    if (!row) return null;
    return Date.now() - Number(row.at ?? 0) <= maxAgeMs ? row : null;
  };
  const lookup = async (player) => {
    if (budget && budget.left <= 0) return null;
    if (budget) budget.left -= 1;
    const point = (await playerPose({ connection, gamertag: player.name, serverId: player.serverId }).catch(() => null))?.position ?? null;
    return point ? remember(player.name, { ...point, at: Date.now() }) : null;
  };

  for (const player of players) {
    let position = player.position ?? trackedPosition(guildId, player.name) ?? memorized(player.name, 15_000) ?? null;
    if (nearOnly) {
      // The watch runs often, so it only asks the server about a player the
      // position tracker saw near the box. The gate follows the box size, so a
      // large booth has no blind corners.
      const reach = Math.max(Number(booth.sizeX) || 0, Number(booth.sizeZ) || 0) / 2 + NEAR_METERS;
      if (!position) {
        position = await lookup(player);
      } else {
        const age = position.at ? Date.now() - position.at : 0;
        if (age > 4_000) position = memorized(player.name, 4_000) ?? (await lookup(player)) ?? position;
      }
      if (!position || distanceToBox(booth, position) > reach) continue;
    } else if (!position) {
      // This console's `playerlist` carries no position, and `posi` is a chat
      // command. Ask `server.printpos`, or every entry looks like "outside".
      position = (await playerPose({ connection, gamertag: player.name, serverId: player.serverId })).position;
    }
    if (position && pointInBooth(booth, position)) inside.push({ gamertag: player.name, position });
  }
  return { players, inside };
}

/** Extra metres around the box that count as near for the watch gate. */
const NEAR_METERS = 4;

function distanceToBox(box, position) {
  const dx = Number(position.x) - Number(box.x);
  const dz = Number(position.z) - Number(box.z);
  return Math.hypot(Number.isFinite(dx) ? dx : 0, Number.isFinite(dz) ? dz : 0);
}

/** Short pause so a just-moved player shows inside or outside on the next poll. */
function wait(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
  });
}

/** Runs the booth action for one player: teleport, kit or queue. */
async function runBoothAction({ guildId, connection, booth, gamertag }) {
  const destination = parsePosition(boothDestination(booth));
  const kitName = booth.kitName ?? (booth.actionType === 'kit' ? booth.actionData : null);

  // A booth can teleport, give a kit, or do both on one entry.
  let teleported = false;
  if (destination) {
    const command = buildTeleportCommand({ gamertag, x: destination.x, y: destination.y, z: destination.z });
    const reply = await queueZoneCommand(guildId, connection, command);
    log.info(`Booth ${booth.name} teleport ${gamertag}: ${command} -> ${JSON.stringify(zoneReplyText(reply).slice(0, 200))}`);
    teleported = true;
  }

  if (!kitName) return { action: teleported ? 'teleported' : 'queued' };

  const key = `${occupancyKey(guildId, booth.name)}:${String(gamertag).toLowerCase()}`;
  loadKitGrants();
  if (Date.now() - Number(kitGrants.get(key) ?? 0) < KIT_GRANT_COOLDOWN_MS) {
    return { action: teleported ? 'teleported' : 'kit-cooldown' };
  }
  const link = getLinkByGamertag(guildId, gamertag);
  if (!link) return { action: teleported ? 'teleported' : 'kit-no-link' };

  // A booth kit must be a registered kit: it fires the console gift command
  // and records the inventory row. It is free because entry already decides
  // who gets it; a product kit still goes through the shop and its price.
  const kit = (getGuildSettings(guildId).misc.kits ?? []).find(
    (entry) => String(entry.name).toLowerCase() === String(kitName).toLowerCase(),
  );
  if (!kit) return { action: teleported ? 'teleported' : 'kit-unknown' };

  const delivered = await provideKit({ guildId, userId: link.user_id, kit: { ...kit, price: 0 }, gamertag, connection });
  kitGrants.set(key, Date.now());
  saveKitGrants();
  const action = delivered?.delivered ? 'kit-granted' : delivered?.queued ? 'kit-queued' : 'kit-refused';
  return { action: teleported ? `${action}+teleported` : action };
}

/**
 * Handles one enter or leave message from the console.
 * `actionType: teleport` moves the player, `kit` adds the kit to their linked
 * account, and `queue` only tracks the occupants for matching.
 *
 * The console sends the message as `SERVER`, so the speaker cannot be used.
 * The bot reads the live player list and compares who is inside the box with
 * the occupants it already knows. This also fixes kits and teleports that
 * never fired when the message carried no player name.
 */
export async function handleBoothEntry(args) {
  const result = await handleBoothEntryUnlocked(args);

  // Keep the last entry attempt, not a later leave, so diagnose shows the failure.
  if (!args.leaving) {
    const records = result.entries?.length
      ? result.entries.map((entry) => ({
          handled: true,
          reason: null,
          action: entry.action ?? null,
          gamertag: entry.gamertag,
          position: entry.position ?? null,
          source: entry.source ?? null,
          at: Date.now(),
        }))
      : [
          {
            handled: false,
            reason: result.reason ?? 'no-action',
            action: null,
            gamertag: null,
            position: null,
            source: null,
            at: Date.now(),
          },
        ];
    for (const record of records) {
      await recordEntry(args.guildId, args.boothName, record);
      log.info(
        `Booth ${args.boothName} entry ${record.gamertag ?? 'unknown'}: ${record.handled ? record.action ?? 'handled' : record.reason}`,
      );
    }
  }
  return result;
}

async function handleBoothEntryUnlocked({ guildId, connection, boothName, leaving = false }) {
  const booth = await findBooth({ guildId, boothName });
  if (!booth) return { handled: false, reason: 'unknown-booth', entries: [] };

  let { inside } = await playersInsideBooth({ guildId, connection, booth });
  const insideNow = () => new Map(inside.map((player) => [player.gamertag.toLowerCase(), player]));

  if (leaving) {
    let gone = boothOccupants(guildId, booth.name).filter((name) => !insideNow().has(name.toLowerCase()));
    if (gone.length === 0) {
      // The list can lag one poll behind the leave message.
      await wait(600);
      ({ inside } = await playersInsideBooth({ guildId, connection, booth }));
      gone = boothOccupants(guildId, booth.name).filter((name) => !insideNow().has(name.toLowerCase()));
    }
    for (const name of gone) {
      leave(guildId, booth.name, name);
      recentTeleports.delete(guardKey(guildId, booth.name, name));
    }
    return { handled: true, booth, occupants: boothOccupants(guildId, booth.name), entries: [] };
  }

  let newcomers = inside.filter(
    (player) => !boothOccupants(guildId, booth.name).some((name) => name.toLowerCase() === player.gamertag.toLowerCase()),
  );
  if (newcomers.length === 0) {
    // A player who just stepped in may not show on the first poll.
    await wait(600);
    ({ inside } = await playersInsideBooth({ guildId, connection, booth }));
    newcomers = inside.filter(
      (player) => !boothOccupants(guildId, booth.name).some((name) => name.toLowerCase() === player.gamertag.toLowerCase()),
    );
  }
  if (newcomers.length === 0) return { handled: false, reason: 'outside', entries: [] };

  const entries = await runEntryActions({ guildId, connection, booth, inside: newcomers });

  return {
    handled: true,
    booth,
    occupants: boothOccupants(guildId, booth.name),
    entries,
    action: entries.at(-1)?.action ?? null,
  };
}

/**
 * Runs the booth action for each newcomer and marks them inside. Both the old
 * chat path and the position watch use this, so the two paths cannot disagree.
 */
async function runEntryActions({ guildId, connection, booth, inside, source = 'playerlist' }) {
  const entries = [];
  for (const player of inside.slice(0, 5)) {
    enter(guildId, booth.name, player.gamertag);
    // A player the return box just put here must stay, not bounce back out.
    if (justTeleported(guildId, booth.name, player.gamertag)) {
      entries.push({ gamertag: player.gamertag, position: player.position, source, action: 'returned' });
      continue;
    }
    // A colour booth in an open The Booth round rolls for this player instead
    // of running the booth's own kit or teleport.
    const game = await enterTheBooth({
      guildId,
      connection,
      boothName: booth.name,
      gamertag: player.gamertag,
    }).catch(() => null);
    if (game?.played) {
      entries.push({ gamertag: player.gamertag, position: player.position, source, action: `the-booth:${game.action}` });
      continue;
    }

    const { action } = await runBoothAction({ guildId, connection, booth, gamertag: player.gamertag });
    entries.push({ gamertag: player.gamertag, position: player.position, source, action });
  }
  return entries;
}

/**
 * Watches every booth in a guild: entry, leave and the return box. The zone
 * messages carry no marker, so this position sweep is the only trigger.
 * A newcomer gets the booth action (teleport, kit, queue); a player who leaves
 * frees their slot and their teleport guard; a player in the return box goes
 * back to the booth once for each step in.
 */
export async function sweepBooths({ guildId, connection, seedOnly = false }) {
  if (!connection?.connected) return { booths: 0, entries: 0 };
  const booths = await listBooths({ guildId });
  let entries = 0;
  // One memo and one lookup budget per tick, shared by every booth and return
  // box, so one busy booth cannot starve the next one.
  const memo = new Map();
  const budget = { left: 12 };

  for (const booth of booths) {
    const { inside } = await playersInsideBooth({ guildId, connection, booth, nearOnly: true, memo, budget });
    const insideNow = new Set(inside.map((player) => player.gamertag.toLowerCase()));

    for (const name of boothOccupants(guildId, booth.name)) {
      if (insideNow.has(name.toLowerCase())) continue;
      leave(guildId, booth.name, name);
      recentTeleports.delete(guardKey(guildId, booth.name, name));
    }

    // After a restart, players who were already inside must not get the kit
    // again. The first tick only marks them as inside.
    if (seedOnly) {
      for (const player of inside.slice(0, 10)) enter(guildId, booth.name, player.gamertag);
      continue;
    }

    const newcomers = inside.filter(
      (player) => !boothOccupants(guildId, booth.name).some((name) => name.toLowerCase() === player.gamertag.toLowerCase()),
    );
    const fresh = await runEntryActions({ guildId, connection, booth, inside: newcomers, source: 'watch' });
    for (const entry of fresh) {
      await recordEntry(guildId, booth.name, {
        handled: true,
        reason: null,
        action: entry.action ?? null,
        gamertag: entry.gamertag,
        position: entry.position ?? null,
        source: 'watch',
        at: Date.now(),
      });
      log.info(`Booth ${booth.name} entry ${entry.gamertag}: ${entry.action}`);
      entries += 1;
    }

    if (!booth.returnBox) continue;
    const { inside: back } = await playersInsideBooth({ guildId, connection, booth: booth.returnBox, nearOnly: true, memo, budget });
    for (const player of back.slice(0, 5)) {
      if (justTeleported(guildId, booth.name, player.gamertag)) continue;
      const command = buildTeleportCommand({ gamertag: player.gamertag, x: booth.x, y: booth.y, z: booth.z });
      // Set the guard first, so the next sweep sees the player inside the
      // booth as "returned" and does not send them out again.
      recentTeleports.set(guardKey(guildId, booth.name, player.gamertag), Date.now());
      const reply = await queueZoneCommand(guildId, connection, command);
      log.info(`Booth ${booth.name} return ${player.gamertag}: ${command} -> ${JSON.stringify(zoneReplyText(reply).slice(0, 200))}`);
      await recordEntry(guildId, booth.name, {
        handled: true,
        reason: null,
        action: 'returned-to-booth',
        gamertag: player.gamertag,
        position: player.position,
        source: 'return-box',
        at: Date.now(),
      });
      entries += 1;
    }
  }

  return { booths: booths.length, entries };
}

/** Reads the console's own view of a booth zone. Null when the zone is missing. */
export function parseBoothInfo(reply) {
  const text = String(reply ?? '');
  if (!text || /could not find zone/i.test(text)) return null;
  const field = (name) => text.match(new RegExp(`${name} \\[([^\\]]+)\\]`))?.[1] ?? null;
  const tuple = (value) => value?.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const position = tuple(field('Position'));
  const size = tuple(field('Size'));

  return {
    raw: text,
    enabled: field('Enabled'),
    position: position.length >= 3 ? { x: position[0], y: position[1], z: position[2] } : null,
    size: size.length >= 3 ? { x: size[0], y: size[1], z: size[2] } : size[0] != null ? { x: size[0] } : null,
    type: field('Type'),
    showArea: field('Show Area'),
    showChatMessage: field('Show Chat Message'),
    color: field('Color'),
    // The marker itself has brackets, so read up to the next field.
    enterMessage: text.match(/Enter Message \[(.*?)\]\s+Leave Message/s)?.[1] ?? null,
    leaveMessage: text.match(/Leave Message \[(.*)\]\s*$/s)?.[1] ?? null,
  };
}

/**
 * Compares the saved booth with the console and explains why an entry may not
 * fire: missing zone, moved box, chat off, wrong action data or a missing kit.
 */
export async function diagnoseBooth({ guildId, connection, boothName }) {
  const booth = await findBooth({ guildId, boothName });
  if (!booth) throw new ValidationError(`There is no booth named **${boothName}**.`);

  const info = connection?.connected
    ? parseBoothInfo(await connection.request(`zones.customzoneinfo "${booth.zoneName}"`, 6000).catch(() => ''))
    : null;
  const checks = [];
  const check = (ok, label, detail = null) => checks.push({ ok, label, detail });

  check(Boolean(connection?.connected), 'WebRCON connected');
  check(Boolean(info), 'Zone exists on the server', info ? null : `No ${booth.zoneName} in the console`);

  if (info) {
    const close = (a, b) => Math.abs(Number(a) - Number(b)) <= 0.01;
    check(
      Boolean(info.position) && close(info.position.x, booth.x) && close(info.position.y, booth.y) && close(info.position.z, booth.z),
      'Console position matches the saved booth',
      info.position ? `console (${info.position.x}, ${info.position.y}, ${info.position.z}) · saved (${booth.x}, ${booth.y}, ${booth.z})` : null,
    );
    check(
      Boolean(info.size) && close(info.size.x, booth.sizeX) && close(info.size.y, booth.sizeY) && close(info.size.z, booth.sizeZ),
      'Console size matches the saved booth',
      info.size ? `console ${info.size.x}×${info.size.y}×${info.size.z}` : null,
    );
    check(String(info.type).toLowerCase() === 'box', 'Zone type is Box', info.type ?? null);
    check(String(info.showArea) === 'True', 'Show area is on', info.showArea ?? null);
    check(String(info.showChatMessage) === 'True', 'Chat message is on', info.showChatMessage ?? null);
    const expectedEnter = boothMessages(booth).enter;
    check(String(info.enterMessage ?? '').trim() === expectedEnter, 'Enter message matches the saved text', info.enterMessage ?? null);
  }

  const kitName = booth.kitName ?? (booth.actionType === 'kit' ? booth.actionData : null);
  const destination = boothDestination(booth);

  if (kitName) {
    const kit = (getGuildSettings(guildId).misc.kits ?? []).find(
      (entry) => String(entry.name).toLowerCase() === String(kitName).toLowerCase(),
    );
    check(Boolean(kit), `Kit **${kitName}** is registered`, kit ? null : 'Add it in /kit-panel');
  }
  if (destination) {
    check(Boolean(parsePosition(destination)), 'Teleport destination is valid', destination);
  } else if (['teleport', 'both'].includes(booth.actionType)) {
    check(false, 'Teleport destination is set', 'Press Gather POS destination on the booth panel.');
  }

  return {
    booth,
    console: info,
    checks,
    occupants: boothOccupants(guildId, booth.name),
    recentLines: recentZoneLines(guildId),
    lastEntry: booth.lastEntry ?? null,
    entryHistory: booth.entryHistory ?? [],
  };
}

export function boothsFilePath() {
  return boothsFile();
}
