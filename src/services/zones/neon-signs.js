import path from 'node:path';
import { env } from '../../config/env.js';
import { createLogger } from '../../core/logger.js';
import { ValidationError } from '../../core/errors.js';
import { textToPixels } from './font-5x7.js';
import { parseColor, rgbToHex, rgbTuple } from './colors.js';
import { createJsonStore, removeZones, runZoneCommands } from './zone-store.js';

const log = createLogger('neon-signs');

/**
 * Neon signs built from small Sphere custom zones.
 *
 * The console refuses a sixth zone near five others, so a dot cannot be created
 * in its letter position. Each dot is created 120 m away and then moved into the
 * letter with `position`, which the console does not check. Live test on
 * Astro 3X: 12 dots created 4 m apart and moved into a 2.05 m grid, all
 * accepted, and `zones.customzoneinfo` showed the new positions.
 *
 * The console refuses a sphere radius of 1 or less ("Input a size greater than
 * 1"), so one dot is 1.05 m and a letter is about 8 x 12 m. Dots overlap by
 * 20%, so two colours blend where they meet.
 */

export const DOT_RADIUS = 1.05;
/** Spacing is 2 x radius x this, so 1.68 m and a 20% overlap. */
export const DOT_OVERLAP = 0.8;
export const DOT_SPACING = DOT_RADIUS * 2 * DOT_OVERLAP;
/** Rows of dots between the upper and the lower line. */
export const LINE_GAP_ROWS = 2;
/**
 * How far from the sign a dot is created before it is moved into place.
 * Keep it well outside the console's "5 zones nearby" radius for the finished
 * sign, so a wide sign does not block its own later dots.
 */
export const STAGING_DISTANCE = 120;
export const MIN_COLORS = 2;
export const MAX_COLORS = 5;
export const MAX_DOTS = 200;
export const MAX_SIGN_ZONE_NAME = 48;
export const MAX_SIGN_NAME = 20;
export const MAX_SIGN_TEXT = 12;

const signStore = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'signs.json'),
  key: 'signs',
  label: 'neon-signs',
});

/** Reads signs.json. A missing file is normal; a broken one is reported and kept. */
export const readSigns = signStore.read;
const writeSigns = signStore.write;

export function cleanSignName(value) {
  const name = String(value ?? '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, MAX_SIGN_NAME);
  if (!name) throw new ValidationError('The sign name needs letters or numbers.');
  if (!/^[A-Za-z0-9]/.test(name)) throw new ValidationError('The sign name must start with a letter or number.');
  return name;
}

export function zoneNameFor(signName, index) {
  return `sign_${signName}_${String(index).padStart(4, '0')}`.slice(0, MAX_SIGN_ZONE_NAME);
}

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

/** Rotates a horizontal offset around the Y axis so the sign faces `yaw`. */
export function dotPosition({ anchor, yaw, offsetX, offsetY }) {
  const radians = (Number(yaw) || 0) * (Math.PI / 180);
  return {
    x: round(anchor.x + offsetX * Math.cos(radians)),
    y: round(anchor.y + offsetY),
    z: round(anchor.z + offsetX * Math.sin(radians)),
  };
}

/** Where a dot waits before it is moved into the sign. */
export function stagingPoint(anchor) {
  const x = Number(anchor?.x) || 0;
  return {
    x: round(x + (x >= 0 ? -STAGING_DISTANCE : STAGING_DISTANCE)),
    y: round(Number(anchor?.y) || 0),
    z: round(Number(anchor?.z) || 0),
  };
}

/** 2 to 5 colours, separated by commas. */
export function resolvePalette(colors) {
  const parts = Array.isArray(colors) ? colors : String(colors ?? '').split(/[;,]/);
  const list = parts.map((part) => String(part).trim()).filter(Boolean);
  if (list.length < MIN_COLORS) {
    throw new ValidationError(
      `Give ${MIN_COLORS} to ${MAX_COLORS} colours, separated by commas, for example \`cyan,magenta\`.`,
    );
  }
  if (list.length > MAX_COLORS) {
    throw new ValidationError(`Use ${MAX_COLORS} colours or fewer.`);
  }
  return list.map(parseColor);
}

/**
 * Builds the command list for one sign without sending anything. Exported so
 * tests can check the geometry, colours and command syntax without a server.
 * `random` is injectable so a test gets the same colours every run.
 */
export function buildSignCommands({ signName, text, text2 = null, anchor, yaw = 0, colors, random = Math.random }) {
  const upper = textToPixels(text);
  if (!upper.text) throw new ValidationError('The sign text is empty.');
  if (upper.pixels.length === 0) throw new ValidationError('The sign text has no readable characters.');

  const lower = text2 ? textToPixels(text2) : null;
  if (lower && lower.pixels.length === 0) throw new ValidationError('The lower line has no readable characters.');

  const width = Math.max(upper.width, lower?.width ?? 0);
  const height = upper.height + (lower ? LINE_GAP_ROWS + lower.height : 0);
  const palette = resolvePalette(colors);
  const name = cleanSignName(signName);
  const anchorPoint = { x: Number(anchor.x) || 0, y: Number(anchor.y) || 0, z: Number(anchor.z) || 0 };
  const spacing = DOT_SPACING;
  const staging = stagingPoint(anchorPoint);

  const commands = [];
  const zoneNames = [];
  const dots = [];

  const placeLine = (line, rowOffset) => {
    const colOffset = (width - line.width) / 2;
    for (const pixel of line.pixels) {
      const col = pixel.col + colOffset;
      const row = pixel.row + rowOffset;
      const offsetX = (col - (width - 1) / 2) * spacing;
      const offsetY = ((height - 1) / 2 - row) * spacing;
      const position = dotPosition({ anchor: anchorPoint, yaw, offsetX, offsetY });
      const color = palette[Math.min(palette.length - 1, Math.floor(random() * palette.length))];
      const zoneName = zoneNameFor(name, dots.length + 1);

      // PvP, NPC damage, radiation, building damage and building are all off.
      // The dot is a light, not a rule change, so its chat message is off too.
      commands.push(
        `zones.createcustomzone "${zoneName}" (${staging.x},${staging.y},${staging.z}) 0 Sphere ${DOT_RADIUS} 0 0 0 0 0`,
        `zones.editcustomzone "${zoneName}" position (${position.x},${position.y},${position.z})`,
        `zones.editcustomzone "${zoneName}" color ${rgbTuple(color)}`,
        `zones.editcustomzone "${zoneName}" showchatmessage 0`,
      );
      zoneNames.push(zoneName);
      dots.push({ zoneName, position, color: rgbToHex(color) });
    }
  };

  placeLine(upper, 0);
  if (lower) placeLine(lower, upper.height + LINE_GAP_ROWS);

  if (dots.length > MAX_DOTS) {
    throw new ValidationError(
      `That sign needs ${dots.length} zones. The limit is ${MAX_DOTS}. Use shorter text, or a lower line only.`,
    );
  }

  return {
    signName: name,
    text: upper.text,
    text2: lower?.text ?? null,
    radius: DOT_RADIUS,
    spacing,
    width,
    height,
    colors: palette.map(rgbToHex),
    staging,
    zoneNames,
    dots,
    commands,
  };
}

/**
 * Spawns a sign zone by zone through the guild rate limiter and saves it to
 * signs.json. Throws after cleaning up if the console rejects any zone.
 */
export async function createNeonSign({
  guildId,
  connection,
  signName,
  text,
  text2 = null,
  anchor,
  yaw = 0,
  colors,
  ownerDiscordId = null,
  isAdmin = false,
  expiresAt = null,
  random = Math.random,
  now = () => Date.now(),
}) {
  if (!isAdmin) throw new ValidationError('Only staff can make neon signs.');
  if (!anchor || ![anchor.x, anchor.y, anchor.z].every((value) => Number.isFinite(Number(value)))) {
    throw new ValidationError('The server did not report a position.');
  }

  const state = await readSigns();
  const name = cleanSignName(signName);
  const existing = state.signs.find(
    (entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase(),
  );
  if (existing) throw new ValidationError(`A sign named **${existing.name}** already exists on this server. Delete it first.`);

  const plan = buildSignCommands({ signName: name, text, text2, anchor, yaw, colors, random });
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const failures = await runZoneCommands({ guildId, connection, commands: plan.commands });

  if (failures.length > 0) {
    await deleteZoneNames({ guildId, connection, zoneNames: plan.zoneNames }).catch(() => null);
    throw new ValidationError(`The server refused the sign: ${failures[0].slice(0, 300)}`);
  }

  const entry = {
    name: plan.signName,
    guildId: String(guildId),
    text: plan.text,
    text2: plan.text2,
    anchor: { x: Number(anchor.x), y: Number(anchor.y), z: Number(anchor.z) },
    yaw: Number(yaw) || 0,
    radius: plan.radius,
    spacing: plan.spacing,
    width: plan.width,
    height: plan.height,
    colors: plan.colors,
    zoneNames: plan.zoneNames,
    dots: plan.dots,
    ownerDiscordId: ownerDiscordId ? String(ownerDiscordId) : null,
    isAdmin: Boolean(isAdmin),
    createdAt: now(),
    expiresAt: expiresAt == null ? null : Number(expiresAt),
  };

  state.signs.push(entry);
  try {
    await writeSigns(state);
  } catch (error) {
    // Do not leave dot zones in the world when the sign record was not saved.
    const failures = await deleteZoneNames({ guildId, connection, zoneNames: plan.zoneNames }).catch((cleanupError) => [cleanupError.message]);
    if (failures.length > 0) {
      log.warn(`Neon sign ${entry.name} save failed; some zones stayed: ${failures[0]}`);
      error.message = `${error.message} Some dot zones could not be removed: ${String(failures[0]).slice(0, 120)}.`;
    }
    throw error;
  }
  log.info(`Created neon sign ${entry.name} (${entry.zoneNames.length} zones) for guild ${guildId}.`);
  return entry;
}

async function deleteZoneNames({ guildId, connection, zoneNames }) {
  return removeZones({ guildId, connection, zoneNames });
}

/**
 * Puts a saved sign back after a game-server start. Zones do not survive a
 * restart, so every dot is created again and moved to its saved position with
 * its saved colour. Leftover zones with the same names go first.
 */
export async function rebuildNeonSign({ guildId, connection, row }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const dots = Array.isArray(row?.dots) ? row.dots : [];
  if (dots.length === 0) throw new ValidationError('This saved sign has no dot list, so it cannot be rebuilt. Build it again.');

  await deleteZoneNames({ guildId, connection, zoneNames: row.zoneNames ?? [] }).catch(() => null);

  const staging = stagingPoint(row.anchor);
  const commands = [];
  for (const dot of dots) {
    commands.push(
      `zones.createcustomzone "${dot.zoneName}" (${staging.x},${staging.y},${staging.z}) 0 Sphere ${row.radius ?? DOT_RADIUS} 0 0 0 0 0`,
      `zones.editcustomzone "${dot.zoneName}" position (${dot.position.x},${dot.position.y},${dot.position.z})`,
      `zones.editcustomzone "${dot.zoneName}" color ${rgbTuple(parseColor(dot.color))}`,
      `zones.editcustomzone "${dot.zoneName}" showchatmessage 0`,
    );
  }

  const failures = await runZoneCommands({ guildId, connection, commands });
  return { dots: dots.length, failures };
}

/** Deletes every sub-zone of a sign and removes it from signs.json. */
export async function deleteNeonSign({ guildId, connection, signName, ownerDiscordId = null, isAdmin = false }) {
  const state = await readSigns();
  const name = cleanSignName(signName);
  const index = state.signs.findIndex(
    (entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase(),
  );
  if (index === -1) throw new ValidationError(`There is no sign named **${name}** on this server.`);

  const entry = state.signs[index];
  if (!isAdmin && String(entry.ownerDiscordId ?? '') !== String(ownerDiscordId ?? '')) {
    throw new ValidationError('You can only delete your own sign.');
  }

  if (!connection?.connected) throw new ValidationError('The Rust server is not connected. The sign stays saved and can be deleted later.');

  const failures = await deleteZoneNames({ guildId, connection, zoneNames: entry.zoneNames ?? [] });
  if (failures.length > 0) {
    throw new ValidationError(`Some zones were not deleted (${failures[0].slice(0, 200)}). The sign stays saved; try again.`);
  }

  state.signs.splice(index, 1);
  await writeSigns(state);
  log.info(`Deleted sign ${entry.name} (${entry.zoneNames?.length ?? 0} zones).`);
  return entry;
}

export async function listSigns({ guildId = null, ownerDiscordId = null } = {}) {
  const state = await readSigns();
  return state.signs
    .filter((entry) => guildId == null || String(entry.guildId) === String(guildId))
    .filter((entry) => ownerDiscordId == null || String(entry.ownerDiscordId ?? '') === String(ownerDiscordId));
}

export async function findSign({ guildId, signName }) {
  const name = cleanSignName(signName);
  const state = await readSigns();
  return (
    state.signs.find(
      (entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase(),
    ) ?? null
  );
}

/** Used by the expiration sweep and by tests; removes one entry only. */
export async function forgetSign({ guildId, signName }) {
  const state = await readSigns();
  const before = state.signs.length;
  state.signs = state.signs.filter(
    (entry) =>
      !(String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === String(signName).toLowerCase()),
  );
  if (state.signs.length !== before) await writeSigns(state);
  return before - state.signs.length;
}

/**
 * Deletes every sign whose expiresAt has passed.
 * Needs a live connection: a guild without one is skipped so nothing is lost
 * and the next sweep (or the next boot) tries again.
 */
export async function sweepExpiredSigns({ rconManager, now = () => Date.now(), onExpired = null } = {}) {
  const state = await readSigns();
  const due = state.signs.filter((entry) => entry.expiresAt !== null && Number(entry.expiresAt) <= now());
  const removed = [];
  const skipped = [];

  for (const entry of due) {
    const connection = rconManager?.connectionFor?.(entry.guildId) ?? null;
    if (!connection?.connected) {
      skipped.push({ name: entry.name, guildId: entry.guildId, reason: 'offline' });
      continue;
    }

    const failures = await deleteZoneNames({ guildId: entry.guildId, connection, zoneNames: entry.zoneNames ?? [] });
    if (failures.length > 0) {
      skipped.push({ name: entry.name, guildId: entry.guildId, reason: failures[0] });
      continue;
    }

    await forgetSign({ guildId: entry.guildId, signName: entry.name });
    removed.push(entry);
    log.info(`Expired sign ${entry.name} removed from guild ${entry.guildId}.`);
    if (onExpired) {
      await Promise.resolve(onExpired(entry)).catch((error) => log.warn(`Expired sign notice failed for ${entry.name}`, error));
    }
  }

  return { removed, skipped, due: due.length };
}
