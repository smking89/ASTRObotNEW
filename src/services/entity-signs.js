import path from 'node:path';
import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { entitySpawnSucceeded } from '../config/entities.js';
import { env } from '../config/env.js';
import { createJsonStore } from './zones/zone-store.js';
import { ensureProtectBox } from './zones/protect-boxes.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { FONT_5X7, GLYPH_HEIGHT, GLYPH_WIDTH, LETTER_GAP } from './zones/font-5x7.js';

/**
 * Entity signs: text made from real game entities (stone nodes, boxes, barrels)
 * placed on a 5x7 grid. This is the way signs work on Rust Console without
 * plugins; the custom-zone route stops at five nearby zones.
 */

const log = createLogger('entity-signs');

export const MAX_SIGN_PIXELS = 140;
export const MAX_SIGN_TEXT = 12;

export const SIGN_PIXELS = Object.freeze({
  stone: { name: 'Stone Node', shortname: 'stone-ore' },
  metal: { name: 'Metal Node', shortname: 'metal-ore' },
  sulfur: { name: 'Sulphur Node', shortname: 'sulfur-ore' },
  woodbox: { name: 'Wood Storage Box', shortname: 'woodbox_deployed' },
  barrel: { name: 'Barrel', shortname: 'loot_barrel_1' },
});

const round = (value) => Math.round(Number(value) * 100) / 100;

/**
 * Turns text into entity points in front of the staff member.
 * The sign faces the player: columns run along the right vector and rows go up.
 */
/** Letters the font knows, upper case, cut to the limit. */
export function cleanSignText(text) {
  return String(text ?? '')
    .toUpperCase()
    .split('')
    .map((char) => (FONT_5X7[char] ? char : ' '))
    .join('')
    .trim()
    .slice(0, MAX_SIGN_TEXT);
}

/** The dots as text, so staff can see the sign before they spawn anything. */
export function renderSignPreview({ text, spacing = 3 }) {
  const clean = cleanSignText(text);
  if (!clean) throw new ValidationError('The sign needs letters or numbers.');
  const gap = Math.min(5, Math.max(1, Number(spacing) || 3));
  const lines = [];
  let dots = 0;
  for (let row = 0; row < GLYPH_HEIGHT; row += 1) {
    let line = '';
    for (const char of [...clean]) {
      const glyph = FONT_5X7[char] ?? FONT_5X7[' '];
      line += `${glyph[row] ?? ''}`.padEnd(GLYPH_WIDTH, ' ');
    }
    dots += [...line].filter((spot) => spot === '#').length;
    lines.push(line);
  }
  const columns = clean.length * GLYPH_WIDTH + Math.max(0, clean.length - 1) * LETTER_GAP;
  return { text: clean, grid: lines.join('\n'), dots, columns, rows: GLYPH_HEIGHT, spacing: gap };
}

export function buildEntitySignPlan({ text, x, y, z, yaw = 0, spacing = 3, flip = false, rotate = 0 }) {
  const clean = cleanSignText(text);
  if (!clean) throw new ValidationError('The sign needs letters or numbers.');
  if (![x, y, z].every((value) => Number.isFinite(Number(value)))) {
    throw new ValidationError('The server did not report a position.');
  }

  const gap = Math.min(5, Math.max(1, Number(spacing) || 3));
  const columns = clean.length * GLYPH_WIDTH + Math.max(0, clean.length - 1) * LETTER_GAP;
  const turn = Number(rotate) || 0;
  const radians = (((Number(yaw) || 0) + turn) * Math.PI) / 180;
  const right = { x: Math.cos(radians), z: -Math.sin(radians) };
  const forward = { x: Math.sin(radians), z: Math.cos(radians) };

  const pixels = [];
  for (const [index, char] of [...clean].entries()) {
    const glyph = FONT_5X7[char] ?? FONT_5X7[' '];
    const base = index * (GLYPH_WIDTH + LETTER_GAP);
    for (let row = 0; row < GLYPH_HEIGHT; row += 1) {
      const line = glyph[row] ?? '';
      for (let col = 0; col < GLYPH_WIDTH; col += 1) {
        if (line[col] !== '#') continue;
        const gridCol = base + col - columns / 2 + 0.5;
        // Flip turns the order around, for a sign that reads from the far side.
        const side = flip ? -gridCol : gridCol;
        pixels.push({
          // 2 m in front of the player, so no pixel lands inside them.
          x: round(Number(x) + right.x * side * gap + forward.x * 2),
          y: round(Number(y) + 0.5 + row * gap),
          z: round(Number(z) + right.z * side * gap + forward.z * 2),
        });
      }
    }
  }

  if (pixels.length > MAX_SIGN_PIXELS) {
    throw new ValidationError(
      `That sign needs ${pixels.length} entities. The limit is ${MAX_SIGN_PIXELS}. Use shorter text, or a bigger spacing for a wider sign.`,
    );
  }
  return { text: clean, spacing: gap, columns, rows: GLYPH_HEIGHT, flip: Boolean(flip), rotate: turn, pixels };
}

/** Spawns every pixel, four commands at a time. Returns the count and errors. */
export async function spawnEntitySign({ connection, shortname, plan }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  let spawned = 0;
  const ids = [];
  const failures = [];
  for (let index = 0; index < plan.pixels.length; index += 4) {
    const chunk = plan.pixels.slice(index, index + 4);
    await Promise.all(
      chunk.map(async (point) => {
        try {
          const reply = await connection.request(`entity.spawn ${shortname} ${point.x},${point.y},${point.z}`, 6000);
          if (entitySpawnSucceeded(reply)) {
            spawned += 1;
            const id = parseSpawnedEntityId(reply);
            if (id) ids.push(id);
          } else {
            failures.push(String(reply ?? 'no reply'));
          }
        } catch (error) {
          failures.push(error.message);
        }
      }),
    );
  }
  return { spawned, ids, failed: failures.length, firstError: failures[0] ?? null };
}

/** `server spawned woodbox_deployed[2494616] at (...)` -> `2494616`. */
export function parseSpawnedEntityId(reply) {
  return String(reply ?? '').match(/\[(\d+)\]/)?.[1] ?? null;
}

/** `entid kill <id>` is the one command that removes one spawned entity. */
export async function removeSignEntities({ connection, ids }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const remaining = [];
  const failures = [];
  for (const id of ids) {
    try {
      const reply = String(await connection.request(`entid kill ${id}`, 6000) ?? '');
      // A removed entity answers with an empty line. Error text keeps the id.
      if (/not found|invalid|error|could not|unknown/i.test(reply)) {
        remaining.push(id);
        failures.push(reply.slice(0, 160));
      }
    } catch (error) {
      remaining.push(id);
      failures.push(error.message);
    }
  }
  return { removed: ids.length - remaining.length, remaining, failures };
}

/** Saved signs, so a bad one can be found and removed by name. */
const store = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'entity-signs.json'),
  key: 'signs',
  label: 'entity-signs',
});

/** Last uptime seen per server, so a restart is easy to spot. */
const uptimeStore = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'sign-rebuild.json'),
  key: 'servers',
  label: 'sign-rebuild',
});

export const readEntitySigns = store.read;
const writeEntitySigns = store.write;

let storeChain = Promise.resolve();
function withStore(task) {
  const run = storeChain.then(task);
  storeChain = run.catch(() => null);
  return run;
}

function cleanSignName(value, fallback) {
  const name = String(value ?? fallback ?? '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 20);
  if (!name) throw new ValidationError('The saved sign needs a name.');
  return name;
}

/** Saves a sign record. A name that exists gets -2, -3, ... */
export function saveEntitySign({ guildId, name, text, shortname, spacing, x, y, z, yaw = 0, ids, pixels = [], flip = false, rotate = 0, now = () => Date.now() }) {
  if (!Array.isArray(ids) || ids.length === 0) throw new ValidationError('The sign has no saved entities.');
  return withStore(async () => {
    const data = await readEntitySigns();
    const rows = data.signs ?? [];
    const base = cleanSignName(name, text);
    let label = base;
    for (let index = 2; rows.some((row) => row.guildId === guildId && row.name === label); index += 1) {
      label = `${base.slice(0, 17)}-${index}`;
    }
    rows.push({
      guildId,
      name: label,
      text,
      shortname,
      spacing,
      x,
      y,
      z,
      yaw: Number(yaw) || 0,
      ids,
      pixels,
      flip,
      rotate,
      createdAt: now(),
    });
    await writeEntitySigns({ ...data, signs: rows });
    return rows[rows.length - 1];
  });
}

/** `serverinfo` reply -> uptime in seconds, or null. */
export function parseServerUptime(reply) {
  const raw = typeof reply === 'string' ? reply : JSON.stringify(reply ?? '');
  const match = raw.match(/"Uptime"\s*:\s*(\d+(?:\.\d+)?)/i);
  if (!match) return null;
  const seconds = Number(match[1]);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

/** A smaller uptime than last time means the game server started again. */
export function serverRestarted({ previous, current, slackSeconds = 5 }) {
  if (!Number.isFinite(previous) || !Number.isFinite(current)) return false;
  return current + slackSeconds < previous;
}

export async function listEntitySigns({ guildId }) {
  const data = await readEntitySigns();
  return (data.signs ?? []).filter((row) => row.guildId === guildId);
}

/** Removes the saved row and returns it, or throws when the name is unknown. */
export function takeEntitySign({ guildId, name }) {
  const wanted = cleanSignName(name);
  return withStore(async () => {
    const data = await readEntitySigns();
    const rows = data.signs ?? [];
    const row = rows.find((entry) => entry.guildId === guildId && entry.name.toLowerCase() === wanted.toLowerCase());
    if (!row) throw new ValidationError(`No saved sign named \`${wanted}\` on this server.`);
    await writeEntitySigns({ ...data, signs: rows.filter((entry) => entry !== row) });
    return row;
  });
}

/** Changes one saved sign, for example new ids after a rebuild. */
export function updateEntitySign({ guildId, name, patch }) {
  return withStore(async () => {
    const data = await readEntitySigns();
    const rows = data.signs ?? [];
    const index = rows.findIndex((row) => row.guildId === guildId && row.name === name);
    if (index < 0) return null;
    rows[index] = { ...rows[index], ...patch };
    await writeEntitySigns({ ...data, signs: rows });
    return rows[index];
  });
}

/** Puts a row back after a partial removal, so the ids are not lost. */
export function restoreEntitySign(row) {
  return withStore(async () => {
    const data = await readEntitySigns();
    const rows = data.signs ?? [];
    if (!rows.some((entry) => entry.guildId === row.guildId && entry.name === row.name)) rows.push(row);
    await writeEntitySigns({ ...data, signs: rows });
  });
}

/** Finds a saved sign without removing it. */
export async function findEntitySign({ guildId, name }) {
  const wanted = cleanSignName(name);
  const rows = await listEntitySigns({ guildId });
  return rows.find((row) => row.name.toLowerCase() === wanted.toLowerCase()) ?? null;
}

/**
 * The facing of a sign, from its saved dots. A sign made before the yaw was
 * saved still keeps its direction. The text runs along the widest spread, so
 * the principal axis of the dots is the right vector.
 */
export function deriveSignYaw({ pixels, x = 0, z = 0 } = {}) {
  const points = (pixels ?? []).filter(
    (point) => Number.isFinite(Number(point?.x)) && Number.isFinite(Number(point?.z)),
  );
  if (points.length === 0) return 0;

  const meanX = points.reduce((sum, point) => sum + Number(point.x), 0) / points.length;
  const meanZ = points.reduce((sum, point) => sum + Number(point.z), 0) / points.length;
  const offX = meanX - Number(x);
  const offZ = meanZ - Number(z);

  // The text runs wide, so the thin direction of the dots is the way the sign
  // faces. The dots sit 2 m in front of the saved point, which gives the sign.
  let sxx = 0;
  let szz = 0;
  let sxz = 0;
  for (const point of points) {
    const dx = Number(point.x) - meanX;
    const dz = Number(point.z) - meanZ;
    sxx += dx * dx;
    szz += dz * dz;
    sxz += dx * dz;
  }
  if (Math.hypot(offX, offZ) < 0.5 || (sxx === 0 && szz === 0)) return 0;

  const theta = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  let forwardX = -Math.sin(theta);
  let forwardZ = Math.cos(theta);
  if (forwardX * offX + forwardZ * offZ < 0) {
    forwardX = -forwardX;
    forwardZ = -forwardZ;
  }

  const yaw = (Math.atan2(forwardX, forwardZ) * 180) / Math.PI;
  return Math.round(((yaw % 360) + 360) % 360);
}

/** A new word or number for a saved sign, at the same place and direction. */
export function buildSignEditPlan({ row, text, flip, rotate, spacing }) {
  const yaw = Number.isFinite(Number(row.yaw))
    ? Number(row.yaw)
    : deriveSignYaw({ pixels: row.pixels, x: row.x, z: row.z });
  return buildEntitySignPlan({
    text,
    x: row.x,
    y: row.y,
    z: row.z,
    yaw,
    spacing: spacing ?? row.spacing,
    flip: flip ?? row.flip,
    rotate: rotate ?? row.rotate,
  });
}

/** A short zone name for a sign, so two long sign names stay different. */
export function signZoneName(name) {
  const safe = cleanSignName(name);
  let hash = 0;
  for (const char of safe) hash = (hash * 31 + char.charCodeAt(0)) % 1_679_616;
  return `sign-${safe.slice(0, 10)}-${hash.toString(36).padStart(4, '0')}`.slice(0, 20);
}

/**
 * Box that covers a whole sign: the dot area plus 4 m around it, from the floor
 * up. The console needs three numbers per side, so the sign pixels give them.
 */
export function buildSignProtectPlan({ pixels, baseY = 0, name = 'sign', margin = 4 }) {
  if (!Array.isArray(pixels) || pixels.length === 0) {
    throw new ValidationError('The sign needs dots before it can be protected.');
  }
  const xs = pixels.map((point) => Number(point.x));
  const ys = pixels.map((point) => Number(point.y));
  const zs = pixels.map((point) => Number(point.z));
  const clamp = (value) => Math.min(200, Math.max(3, Math.round(value)));
  const width = clamp(Math.max(...xs) - Math.min(...xs) + margin * 2);
  const depth = clamp(Math.max(...zs) - Math.min(...zs) + margin * 2);
  const height = clamp(Math.max(...ys) - Number(baseY) + margin * 2);
  return {
    name: signZoneName(name),
    center: { x: round((Math.min(...xs) + Math.max(...xs)) / 2), z: round((Math.min(...zs) + Math.max(...zs)) / 2) },
    baseY: round(baseY),
    size: { x: width, y: height, z: depth },
  };
}

/** One Box zone over a sign, so players cannot build inside it or break it. */
export async function protectSign({ guildId, connection, row }) {
  const plan = buildSignProtectPlan({ pixels: row.pixels, baseY: row.y, name: row.name });
  const entry = await ensureProtectBox({
    guildId,
    connection,
    name: plan.name,
    x: plan.center.x,
    y: plan.baseY,
    z: plan.center.z,
    width: plan.size.x,
    height: plan.size.y,
    depth: plan.size.z,
  });
  return { name: entry.name, zoneName: entry.zoneName, center: entry.center, size: entry.size, baseY: plan.baseY };
}

/**
 * Puts a new dot set in the world and takes the old one down. A refused spawn
 * leaves the old sign alone. A dot that refuses to die stays saved, so
 * `/sign remove` can still find it. `/sign edit` and `/sign rebuild` share this.
 */
export async function swapSignDots({ connection, row, plan, extra = {}, now = () => Date.now() }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  if (!Array.isArray(plan?.pixels) || plan.pixels.length === 0) {
    throw new ValidationError('This saved sign has no dot list, so it cannot be rebuilt. Build it again.');
  }

  const spawned = await spawnEntitySign({ connection, shortname: row.shortname, plan });
  // All or nothing: one refused dot would leave a sign with a hole and no way
  // back, so the new dots go down and the old sign stays.
  if (spawned.spawned === 0 || spawned.failed > 0) {
    if (spawned.ids.length > 0) await removeSignEntities({ connection, ids: spawned.ids }).catch(() => null);
    throw new ValidationError(
      `The server refused ${spawned.failed || plan.pixels.length} dot(s)${spawned.firstError ? `: ${spawned.firstError.slice(0, 200)}` : '.'} The old sign is still in the world.`,
    );
  }

  const old = await removeSignEntities({ connection, ids: Array.isArray(row.ids) ? row.ids : [] });
  const updated = await updateEntitySign({
    guildId: row.guildId,
    name: row.name,
    patch: {
      text: plan.text ?? row.text,
      ids: [...spawned.ids, ...old.remaining],
      pixels: plan.pixels,
      spacing: plan.spacing ?? row.spacing,
      flip: plan.flip ?? row.flip,
      rotate: plan.rotate ?? row.rotate,
      rebuiltAt: now(),
      ...extra,
    },
  });
  // A second staff member can remove the row mid-swap. Take the new dots down
  // rather than leave entities with no saved row.
  if (!updated) {
    await removeSignEntities({ connection, ids: spawned.ids }).catch(() => null);
    throw new ValidationError('The saved sign was removed while it was changing. The new dots are gone too.');
  }
  return { ...spawned, removed: old.removed, remaining: old.remaining, row: updated };
}

/** Spawns one saved sign again. Old dots go down first, so no second copy stays. */
export async function rebuildSignRow({ connection, row, now = () => Date.now() }) {
  const result = await swapSignDots({ connection, row, plan: { pixels: row.pixels }, now });

  // A restart clears zones too, so a protected sign needs its box again.
  let protectError = null;
  if (row.protect?.name) {
    try {
      await protectSign({ guildId: row.guildId, connection, row });
    } catch (error) {
      protectError = error.message;
      log.warn(`Sign ${row.name} is back, but its protect box is not: ${error.message}`);
    }
  }
  return { ...result, protectError };
}

/** Spawns every saved sign again after a server start, up to `limit` signs. */
export async function rebuildSavedSigns({ guildId, connection, limit = 10, now = () => Date.now() }) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const rows = (await listEntitySigns({ guildId })).filter(
    (row) => Array.isArray(row.pixels) && row.pixels.length > 0,
  );
  let rebuilt = 0;
  let failed = 0;
  let dots = 0;
  for (const row of rows.slice(0, limit)) {
    try {
      const result = await rebuildSignRow({ connection, row, now });
      rebuilt += 1;
      dots += result.spawned;
    } catch (error) {
      failed += 1;
      log.warn(`Sign ${row.name} stayed down: ${error.message.slice(0, 160)}`);
    }
  }
  return { rebuilt, failed, dots, left: Math.max(0, rows.length - limit) };
}

/** The `serverinfo` uptime saved for a server, or null. */
async function readUptimeState(guildId) {
  const { servers } = await uptimeStore.read();
  const row = (servers ?? []).find((entry) => String(entry.guildId) === String(guildId));
  const value = Number(row?.uptime);
  return Number.isFinite(value) ? value : null;
}

async function writeUptimeState(guildId, uptime, now = Date.now()) {
  const state = await uptimeStore.read();
  const servers = (state.servers ?? []).filter((entry) => String(entry.guildId) !== String(guildId));
  servers.push({ guildId: String(guildId), name: 'state', uptime, seenAt: now });
  await uptimeStore.write({ ...state, servers });
}

/**
 * Watches `serverinfo` uptime. A smaller uptime means the game server started
 * again and spawned entities are gone, so the saved signs go back up. A bot
 * restart alone does not trigger a rebuild. A sign that fails keeps the old
 * uptime, so the next check tries again.
 */
export function startSignRebuildLoop({ rconManager, intervalMs = 120_000, limit = 10 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const connection of rconManager?.connections?.values?.() ?? []) {
        if (!connection?.connected) continue;
        const guildId = String(connection.guildId);
        const uptime = parseServerUptime(await connection.request('serverinfo', 6000).catch(() => null));
        if (uptime == null) continue;

        const previous = await readUptimeState(guildId);
        if (!serverRestarted({ previous, current: uptime })) {
          await writeUptimeState(guildId, uptime);
          continue;
        }

        // Staff can keep a saved sign down: `/sign autobuild:false`.
        if (getGuildSettings(guildId)?.entitySigns?.autoRebuild === false) {
          await writeUptimeState(guildId, uptime);
          continue;
        }

        log.info(`Server ${guildId} started again (uptime ${Math.round(previous)}s -> ${Math.round(uptime)}s). Signs go back up.`);
        const result = await rebuildSavedSigns({ guildId, connection, limit });
        if (result.rebuilt > 0) log.info(`Signs rebuilt for ${guildId}: ${result.rebuilt} sign(s), ${result.dots} dot(s).`);
        if (result.left > 0) log.warn(`${result.left} sign(s) wait for the next check.`);
        if (result.failed > 0) {
          log.warn(`${result.failed} sign(s) did not go back up. The next check tries again.`);
          continue;
        }
        await writeUptimeState(guildId, uptime);
      }
    } catch (error) {
      log.warn(`Sign rebuild check failed: ${error.message}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  log.info(`Sign rebuild checks every ${Math.round(intervalMs / 1000)}s.`);

  return () => clearInterval(timer);
}
