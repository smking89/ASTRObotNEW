import path from 'node:path';
import { ValidationError } from '../core/errors.js';
import { entitySpawnSucceeded } from '../config/entities.js';
import { env } from '../config/env.js';
import { createJsonStore } from './zones/zone-store.js';
import { FONT_5X7, GLYPH_HEIGHT, GLYPH_WIDTH, LETTER_GAP } from './zones/font-5x7.js';

/**
 * Entity signs: text made from real game entities (stone nodes, boxes, barrels)
 * placed on a 5x7 grid. This is the way signs work on Rust Console without
 * plugins; the custom-zone route stops at five nearby zones.
 */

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
export function buildEntitySignPlan({ text, x, y, z, yaw = 0, spacing = 3, flip = false, rotate = 0 }) {
  const clean = String(text ?? '')
    .toUpperCase()
    .split('')
    .map((char) => (FONT_5X7[char] ? char : ' '))
    .join('')
    .trim()
    .slice(0, MAX_SIGN_TEXT);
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
export function saveEntitySign({ guildId, name, text, shortname, spacing, x, y, z, ids, pixels = [], flip = false, rotate = 0, now = () => Date.now() }) {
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

/** Puts a row back after a partial removal, so the ids are not lost. */
export function restoreEntitySign(row) {
  return withStore(async () => {
    const data = await readEntitySigns();
    const rows = data.signs ?? [];
    if (!rows.some((entry) => entry.guildId === row.guildId && entry.name === row.name)) rows.push(row);
    await writeEntitySigns({ ...data, signs: rows });
  });
}
