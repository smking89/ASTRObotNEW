import path from 'node:path';
import { env } from '../../config/env.js';
import { createLogger } from '../../core/logger.js';
import { ValidationError } from '../../core/errors.js';
import { textToPixels } from './font-5x7.js';
import { gradientColor, parseColorList, rgbToHex, rgbTuple } from './colors.js';
import { createJsonStore, removeZones, runZoneCommands } from './zone-store.js';

const log = createLogger('neon-signs');

/**
 * Floating neon signs built from tiny Sphere custom zones.
 *
 * The owner console refuses a zone radius of 1 or less ("Input a size greater
 * than 1"), so a dot is 1.05 m at scale 1 and the spacing is 2.05x the radius.
 * A five-letter word is therefore a large floating sign, not a small label.
 * The dot count is capped and every command is rate-limited.
 */

export const MIN_DOT_RADIUS = 1.05;
export const DOT_RADIUS_PER_SCALE = 0.15;
export const DOT_SPACING_FACTOR = 2.05;
/** One dot needs create + showarea + color + chat-off: four commands. */
export const COMMANDS_PER_DOT = 4;
export const MAX_DOTS = 260;
export const MAX_SIGN_ZONE_NAME = 48;
export const MAX_SIGN_NAME = 20;

const GRADIENTS = new Set(['solid', 'horizontal', 'vertical']);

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

export function dotRadiusFor(scale = 1) {
  const numeric = Number(scale) || 1;
  return Math.max(MIN_DOT_RADIUS, DOT_RADIUS_PER_SCALE * numeric);
}

export function zoneNameFor(signName, index) {
  return `sign_${signName}_${String(index).padStart(4, '0')}`.slice(0, MAX_SIGN_ZONE_NAME);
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

function round(value) {
  return Math.round(Number(value) * 100) / 100;
}

function normaliseGradient(mode) {
  const value = String(mode ?? 'solid').toLowerCase();
  return GRADIENTS.has(value) ? value : 'solid';
}

export function resolveGradientColors(colorsInput) {
  const colors = Array.isArray(colorsInput) ? colorsInput.map((entry) => parseColorList(entry, { max: 1, fallback: 'white' })[0]) : parseColorList(colorsInput, { max: 3 });
  return colors.length > 0 ? colors : [[255, 255, 255]];
}

/**
 * Builds the command list for one sign without sending anything. Exported so
 * tests can check the geometry, colours and command syntax without a server.
 */
export function buildSignCommands({ signName, text, anchor, yaw = 0, colors = ['cyan'], gradientMode = 'solid', scale = 1 }) {
  const pixels = textToPixels(text);
  if (!pixels.text) throw new ValidationError('The sign text is empty.');
  if (pixels.pixels.length === 0) throw new ValidationError('The sign text has no readable characters.');
  if (pixels.pixels.length > MAX_DOTS) {
    throw new ValidationError(`That text needs ${pixels.pixels.length} zones. The limit is ${MAX_DOTS}. Use fewer characters.`);
  }

  const radius = dotRadiusFor(scale);
  const spacing = radius * DOT_SPACING_FACTOR;
  const palette = resolveGradientColors(colors);
  const mode = normaliseGradient(gradientMode);
  const name = cleanSignName(signName);
  const anchorPoint = { x: Number(anchor.x) || 0, y: Number(anchor.y) || 0, z: Number(anchor.z) || 0 };

  const commands = [];
  const zoneNames = [];
  const dots = [];

  for (const [index, pixel] of pixels.pixels.entries()) {
    const offsetX = (pixel.col - (pixels.width - 1) / 2) * spacing;
    const offsetY = ((pixels.height - 1) / 2 - pixel.row) * spacing;
    const position = dotPosition({ anchor: anchorPoint, yaw, offsetX, offsetY });
    const color =
      mode === 'horizontal'
        ? gradientColor(palette, pixel.col, pixels.width, 'horizontal')
        : mode === 'vertical'
          ? gradientColor(palette, pixel.row, pixels.height, 'vertical')
          : palette[0];
    const zoneName = zoneNameFor(name, index + 1);

    // PvP, NPC damage, radiation, building damage and building are all off, and
    // no chat message is sent. The dot is a light, not a rule change.
    commands.push(
      `zones.createcustomzone "${zoneName}" (${position.x},${position.y},${position.z}) ${round(yaw)} Sphere ${round(radius)} 0 0 0 0 0`,
      `zones.editcustomzone "${zoneName}" showarea 1`,
      `zones.editcustomzone "${zoneName}" color ${rgbTuple(color)}`,
      `zones.editcustomzone "${zoneName}" showchatmessage 0`,
    );
    zoneNames.push(zoneName);
    dots.push({ zoneName, position, color: rgbToHex(color) });
  }

  return {
    signName: name,
    text: pixels.text,
    radius,
    spacing,
    gradientMode: mode,
    colors: palette.map(rgbToHex),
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
  anchor,
  yaw = 0,
  colors = ['cyan'],
  gradientMode = 'solid',
  scale = 1,
  ownerDiscordId = null,
  isAdmin = false,
  expiresAt = null,
  now = () => Date.now(),
}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  const state = await readSigns();
  const name = cleanSignName(signName);
  const existing = state.signs.find((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase());
  if (existing) throw new ValidationError(`A sign named **${existing.name}** already exists on this server. Delete it first.`);

  const plan = buildSignCommands({ signName: name, text, anchor, yaw, colors, gradientMode, scale });
  const failures = await runZoneCommands({ guildId, connection, commands: plan.commands });

  if (failures.length > 0) {
    await deleteZoneNames({ guildId, connection, zoneNames: plan.zoneNames }).catch(() => null);
    throw new ValidationError(`The server refused the sign: ${failures[0].slice(0, 300)}`);
  }

  const entry = {
    name: plan.signName,
    guildId: String(guildId),
    text: plan.text,
    anchor: { x: Number(anchor.x), y: Number(anchor.y), z: Number(anchor.z) },
    yaw: Number(yaw) || 0,
    scale: Number(scale) || 1,
    colors: plan.colors,
    gradientMode: plan.gradientMode,
    radius: plan.radius,
    zoneNames: plan.zoneNames,
    ownerDiscordId: ownerDiscordId ? String(ownerDiscordId) : null,
    isAdmin: Boolean(isAdmin),
    createdAt: now(),
    expiresAt: expiresAt == null ? null : Number(expiresAt),
  };

  state.signs.push(entry);
  await writeSigns(state);
  log.info(`Created sign ${entry.name} (${entry.zoneNames.length} zones) for guild ${guildId}.`);
  return entry;
}

async function deleteZoneNames({ guildId, connection, zoneNames }) {
  return removeZones({ guildId, connection, zoneNames });
}

/** Deletes every sub-zone of a sign and removes it from signs.json. */
export async function deleteNeonSign({ guildId, connection, signName, ownerDiscordId = null, isAdmin = false }) {
  const state = await readSigns();
  const name = cleanSignName(signName);
  const index = state.signs.findIndex((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase());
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
    .filter((entry) => (guildId == null || String(entry.guildId) === String(guildId)))
    .filter((entry) => (ownerDiscordId == null || String(entry.ownerDiscordId ?? '') === String(ownerDiscordId)));
}

export async function findSign({ guildId, signName }) {
  const name = cleanSignName(signName);
  const state = await readSigns();
  return (
    state.signs.find((entry) => String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === name.toLowerCase()) ?? null
  );
}

/** Used by the expiration sweep and by tests; removes one entry only. */
export async function forgetSign({ guildId, signName }) {
  const state = await readSigns();
  const before = state.signs.length;
  state.signs = state.signs.filter(
    (entry) => !(String(entry.guildId) === String(guildId) && entry.name.toLowerCase() === String(signName).toLowerCase()),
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

/** Test helper: where the file lives (also shown in /sign info for staff). */
export function signsFilePath() {
  return signStore.path();
}
