import { readFileSync } from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
import { getDb } from '../db/index.js';
import { listWipeProfiles } from '../db/repositories/wipes.js';

export const DEFAULT_WORLD_SIZE = 4000;
export const RUST_WORLD_SIZES = Object.freeze([1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500]);
const RUST_GRID_CELL_METERS = 150;

/** Keeps a valid Rust world size. Bad values fall back safely. */
export function normalizeWorldSize(value, fallback = DEFAULT_WORLD_SIZE) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  const rounded = Math.round(number);
  if (rounded < 500 || rounded > 8000) return fallback;
  return rounded;
}

export function formatWorldSize(value) {
  const size = normalizeWorldSize(value);
  return size % 1000 === 0 ? `${size / 1000}k` : `${(size / 1000).toFixed(1).replace(/0$/, '')}k`;
}

/** Number of Rust grid cells on one side. A 3.5k map has 23 cells (A0-W22). */
export function rustGridCells(worldSize = DEFAULT_WORLD_SIZE) {
  return Math.max(6, Math.floor(normalizeWorldSize(worldSize) / RUST_GRID_CELL_METERS));
}

/** Spreadsheet-style column name: A..Z, AA, AB... */
export function rustGridColumn(index) {
  let value = Math.max(0, Math.trunc(Number(index) || 0));
  let label = '';
  do {
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26) - 1;
  } while (value >= 0);
  return label;
}

/** Rust grid reference for a world size, e.g. 3.5k -> A0..W22. */
export function rustGridRef(x, z, worldSize = DEFAULT_WORLD_SIZE) {
  const px = Number(x);
  const pz = Number(z);
  if (!Number.isFinite(px) || !Number.isFinite(pz)) return '--';
  const size = normalizeWorldSize(worldSize);
  const cells = rustGridCells(size);
  const half = size / 2;
  const cell = size / cells;
  const column = Math.min(cells - 1, Math.max(0, Math.floor((px + half) / cell)));
  const row = Math.min(cells - 1, Math.max(0, Math.floor((half - pz) / cell)));
  return `${rustGridColumn(column)}${row}`;
}

export function saveGuildMapInfo({ guildId, worldSize, seed = null, now = Date.now() } = {}) {
  if (!guildId || worldSize == null) return null;
  const size = normalizeWorldSize(worldSize, null);
  if (!size) return null;
  const cleanSeed = seed == null || String(seed).trim() === '' ? null : String(seed).trim().slice(0, 40);
  getDb()
    .prepare(
      `INSERT INTO guild_map_info (guild_id, world_size, seed, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(guild_id) DO UPDATE SET
         world_size = excluded.world_size,
         seed = COALESCE(excluded.seed, guild_map_info.seed),
         updated_at = excluded.updated_at`,
    )
    .run(String(guildId), size, cleanSeed, Number(now));
  return getGuildMapInfo(guildId);
}

export function getSavedGuildMapInfo(guildId) {
  try {
    const row = getDb().prepare('SELECT * FROM guild_map_info WHERE guild_id = ?').get(String(guildId));
    if (!row) return null;
    return {
      worldSize: normalizeWorldSize(row.world_size),
      seed: row.seed ?? null,
      source: 'saved server map',
      updatedAt: Number(row.updated_at) || null,
    };
  } catch {
    return null;
  }
}

function fromWipeProfiles(guildId) {
  try {
    for (const profile of listWipeProfiles(guildId)) {
      let rotation = [];
      try {
        rotation = JSON.parse(profile.map_rotation ?? '[]');
      } catch {
        rotation = [];
      }
      if (!Array.isArray(rotation) || rotation.length === 0) continue;
      const index = (Number(profile.rotation_index) || 0) % rotation.length;
      const entry = rotation[index] ?? rotation[0];
      const worldSize = normalizeWorldSize(entry?.worldsize, null);
      if (!worldSize) continue;
      return {
        worldSize,
        seed: entry?.seed ? String(entry.seed) : null,
        source: 'wipe profile',
        updatedAt: null,
      };
    }
  } catch {
    // No wipe data; next source can still answer.
  }
  return null;
}

function fromServerStateFile(guildId) {
  try {
    const file = path.join(path.dirname(path.resolve(env.databasePath)), 'sign-rebuild.json');
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    const row = (parsed?.servers ?? []).find((entry) => String(entry?.guildId) === String(guildId));
    const worldSize = normalizeWorldSize(row?.worldsize, null);
    if (!worldSize) return null;
    return {
      worldSize,
      seed: row?.seed != null ? String(row.seed) : null,
      source: 'serverinfo',
      updatedAt: Number(row?.seenAt) || null,
    };
  } catch {
    return null;
  }
}

/** Resolves the guild's Rust map size and seed from all saved sources. */
export function getGuildMapInfo(guildId) {
  const saved = getSavedGuildMapInfo(guildId);
  if (saved) return saved;
  const fromWipe = fromWipeProfiles(guildId);
  if (fromWipe) return fromWipe;
  const fromServer = fromServerStateFile(guildId);
  if (fromServer) return fromServer;
  return { worldSize: DEFAULT_WORLD_SIZE, seed: null, source: 'default 4k', updatedAt: null };
}

export function describeGuildMap(guildId, override = {}) {
  const info = getGuildMapInfo(guildId);
  const worldSize = normalizeWorldSize(override.worldSize ?? info.worldSize);
  const seed = override.seed ?? info.seed ?? null;
  const cells = rustGridCells(worldSize);
  const gridMax = `${rustGridColumn(cells - 1)}${cells - 1}`;
  return {
    worldSize,
    worldSizeLabel: formatWorldSize(worldSize),
    seed,
    source: override.worldSize != null ? 'manual' : info.source,
    gridCells: cells,
    gridMin: 'A0',
    gridMax,
  };
}
