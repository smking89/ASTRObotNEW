import path from 'node:path';
import { env } from '../../config/env.js';
import { createLogger } from '../../core/logger.js';
import { ValidationError } from '../../core/errors.js';
import { parseColorList, rgbTuple } from './colors.js';
import { createJsonStore, runZoneCommands } from './zone-store.js';

const log = createLogger('protect-box');

/**
 * Protect boxes: one Box zone over a hand-built base or monument. Building and
 * building damage are off, so players cannot extend or break the build.
 * One zone keeps the console's five-zone local limit out of the way.
 */

export const MAX_PROTECT_METERS = 200;
export const MIN_PROTECT_METERS = 3;
export const MAX_PROTECT_NAME = 20;

const store = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'protects.json'),
  key: 'protects',
  label: 'protect-boxes',
});

export const readProtects = store.read;
const writeProtects = store.write;

const round = (value) => Math.round(Number(value) * 100) / 100;

export function cleanProtectName(value) {
  const name = String(value ?? '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, MAX_PROTECT_NAME);
  if (!name) throw new ValidationError('The protect box needs a name.');
  if (!/^[A-Za-z0-9]/.test(name)) throw new ValidationError('The name must start with a letter or number.');
  return name;
}

function meters(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < MIN_PROTECT_METERS || number > MAX_PROTECT_METERS) {
    throw new ValidationError(`${label} must be ${MIN_PROTECT_METERS} to ${MAX_PROTECT_METERS} metres.`);
  }
  return round(number);
}

/** Command list for one protect box. Pure, so the geometry is testable. */
export function buildProtectCommands({
  name,
  x,
  y,
  z,
  yaw = 0,
  width = 30,
  height = 30,
  depth = 30,
  color = 'cyan',
}) {
  const safe = cleanProtectName(name);
  const sizeX = meters(width, 'Width');
  const sizeY = meters(height, 'Height');
  const sizeZ = meters(depth, 'Depth');
  // The box sits on the floor the staff member stands on.
  const center = { x: round(x), y: round(Number(y) + sizeY / 2), z: round(z) };
  if (![center.x, center.y, center.z].every(Number.isFinite)) {
    throw new ValidationError('The position needs three numbers.');
  }
  const rgb = parseColorList(Array.isArray(color) ? color.join(',') : color, { max: 1, fallback: 'cyan' })[0];
  const zoneName = `protect_${safe}`.slice(0, 48);

  return {
    name: safe,
    zoneName,
    center,
    size: { x: sizeX, y: sizeY, z: sizeZ },
    color: rgb,
    commands: [
      `zones.createcustomzone "${zoneName}" (${center.x},${center.y},${center.z}) ${round(yaw)} Box (${sizeX},${sizeY},${sizeZ}) 0 0 0 0 0`,
      `zones.editcustomzone "${zoneName}" showarea 1`,
      `zones.editcustomzone "${zoneName}" color ${rgbTuple(rgb)}`,
      // No chat message: this box is protection, not an entry zone.
      `zones.editcustomzone "${zoneName}" showchatmessage 0`,
    ],
  };
}

export async function createProtectBox({
  guildId,
  connection,
  name,
  x,
  y,
  z,
  yaw = 0,
  width = 30,
  height = 30,
  depth = 30,
  color = 'cyan',
  now = () => Date.now(),
}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const state = await readProtects();
  const safe = cleanProtectName(name);
  if (state.protects.some((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === safe.toLowerCase())) {
    throw new ValidationError(`A protect box named **${safe}** already exists. Remove it first.`);
  }

  const plan = buildProtectCommands({ name: safe, x, y, z, yaw, width, height, depth, color });
  const failures = await runZoneCommands({ guildId, connection, commands: plan.commands });
  if (failures.length > 0) {
    await runZoneCommands({ guildId, connection, commands: [`zones.deletecustomzone "${plan.zoneName}"`] }).catch(() => null);
    throw new ValidationError(`The server refused the protect box: ${failures[0].slice(0, 300)}`);
  }

  const entry = {
    name: plan.name,
    guildId: String(guildId),
    zoneName: plan.zoneName,
    center: plan.center,
    size: plan.size,
    yaw: round(yaw),
    createdAt: now(),
  };
  state.protects.push(entry);
  await writeProtects(state);
  log.info(`Created protect box ${entry.name} (${entry.size.x}x${entry.size.y}x${entry.size.z} m) in guild ${guildId}.`);
  return entry;
}

/**
 * Makes sure one Box zone exists with this name. Used after a restart and by a
 * protected sign, where the zone must come back without a duplicate error.
 */
export async function ensureProtectBox({
  guildId,
  connection,
  name,
  x,
  y,
  z,
  yaw = 0,
  width = 30,
  height = 30,
  depth = 30,
  color = 'cyan',
  now = () => Date.now(),
}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const plan = buildProtectCommands({ name, x, y, z, yaw, width, height, depth, color });
  // The console refuses a name that already exists, so the old zone goes first.
  // A missing zone answers with an error too; that reply is not a problem here.
  await runZoneCommands({ guildId, connection, commands: [`zones.deletecustomzone "${plan.zoneName}"`] }).catch(() => null);
  const failures = await runZoneCommands({ guildId, connection, commands: plan.commands });
  if (failures.length > 0) {
    await runZoneCommands({ guildId, connection, commands: [`zones.deletecustomzone "${plan.zoneName}"`] }).catch(() => null);
    throw new ValidationError(`The server refused the protect box: ${failures[0].slice(0, 300)}`);
  }

  const state = await readProtects();
  const index = state.protects.findIndex(
    (entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === plan.name.toLowerCase(),
  );
  const entry = {
    name: plan.name,
    guildId: String(guildId),
    zoneName: plan.zoneName,
    center: plan.center,
    size: plan.size,
    yaw: round(yaw),
    createdAt: state.protects[index]?.createdAt ?? now(),
    updatedAt: now(),
  };
  if (index >= 0) state.protects[index] = entry;
  else state.protects.push(entry);
  await writeProtects(state);
  log.info(`Protect box ${entry.name} is up (${entry.size.x}x${entry.size.y}x${entry.size.z} m) in guild ${guildId}.`);
  return entry;
}

export async function deleteProtectBox({ guildId, connection, name }) {
  const state = await readProtects();
  const safe = cleanProtectName(name);
  const index = state.protects.findIndex(
    (entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === safe.toLowerCase(),
  );
  if (index === -1) throw new ValidationError(`There is no protect box named **${safe}**.`);

  const entry = state.protects[index];
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected. The protect box stays saved.');
  const failures = await runZoneCommands({ guildId, connection, commands: [`zones.deletecustomzone "${entry.zoneName}"`] });
  if (failures.length > 0) {
    // A server restart removes custom zones; a missing zone must not block the row.
    const reply = await connection.request('zones.listcustomzones', 6000).catch(() => null);
    // No answer is not proof that the zone is gone: keep the row.
    if (reply == null) {
      throw new ValidationError('The server did not answer the zone list. The protect box stays saved; try again.');
    }
    if (String(reply).includes(`[${entry.zoneName}]`)) {
      throw new ValidationError(`The protect box was not removed: ${failures[0].slice(0, 200)}`);
    }
    log.warn(`Protect box ${entry.name} was already gone from the console; its row was cleared.`);
  }

  state.protects.splice(index, 1);
  await writeProtects(state);
  log.info(`Deleted protect box ${entry.name}.`);
  return entry;
}

export async function listProtectBoxes({ guildId }) {
  return (await readProtects()).protects.filter((entry) => String(entry.guildId) === String(guildId));
}

export function protectsFilePath() {
  return store.path();
}
