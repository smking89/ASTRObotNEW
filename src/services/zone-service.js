import { getDb } from '../db/index.js';
import { uniqueId } from '../utils/random.js';
import { ValidationError } from '../core/errors.js';
import { withinZone } from './rcon/protection.js';

/**
 * Free-form staff zones. A Sphere (stored as circle) or a Box is saved as
 * JSON, matching the shapes Rust Console custom zones support.
 *
 * Modes:
 *   safe    - a kill inside the zone does not score a war or an auto event.
 *   pvp     - open combat. Kept as a marker for the panel and the map.
 *   nobuild - a marker for staff and players. RCON cannot block building.
 */
export const ZONE_MODES = Object.freeze(['safe', 'pvp', 'nobuild']);

// A kill asks for the zones at its point. Keep one parsed list per guild so a
// busy killfeed does not read and parse the whole table for every kill. Staff
// edits clear the entry, and the short age keeps another process in step.
const ZONE_CACHE_MS = 30_000;
const zoneCache = new Map();

export function invalidateZoneCache(guildId = null) {
  if (guildId) zoneCache.delete(String(guildId));
  else zoneCache.clear();
}

function parseShape(raw, { allowLegacy = false } = {}) {
  try {
    const shape = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!shape || typeof shape !== 'object') return null;
    if (shape.type === 'circle') {
      const x = Number(shape.x);
      const z = Number(shape.z);
      const radius = Number(shape.radius);
      if (![x, z, radius].every(Number.isFinite) || radius <= 0) return null;
      return { type: 'circle', x, z, radius };
    }
    if (shape.type === 'box') {
      const x = Number(shape.x);
      const z = Number(shape.z);
      const width = Number(shape.width);
      const depth = Number(shape.depth);
      const height = Number(shape.height);
      const rotation = Number(shape.rotation ?? 0);
      if (![x, z, width, depth, height, rotation].every(Number.isFinite)) return null;
      if (width <= 0 || depth <= 0 || height <= 0) return null;
      return { type: 'box', x, z, width, depth, height, rotation };
    }
    if (allowLegacy && shape.type === 'polygon' && Array.isArray(shape.points) && shape.points.length >= 3) {
      return {
        type: 'polygon',
        points: shape.points.map((point) => ({ x: Number(point.x), z: Number(point.z) })),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function hydrate(row) {
  if (!row) return null;
  return { ...row, shape: parseShape(row.shape, { allowLegacy: true }) };
}

export function addZone({ guildId, name, mode = 'safe', shape, createdBy = null }) {
  const label = String(name ?? '').trim();
  if (!label) throw new ValidationError('Give the zone a name.');
  if (!ZONE_MODES.includes(mode)) throw new ValidationError('Zone mode must be safe, pvp or nobuild.');
  const parsed = parseShape(shape);
  if (!parsed) throw new ValidationError('Zone shape needs a Sphere (x, z, radius) or a Box (x, z, width, depth, height).');

  const id = uniqueId('zone');
  getDb()
    .prepare('INSERT INTO kill_zones (id, guild_id, name, mode, shape, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(guildId), label.slice(0, 60), mode, JSON.stringify(parsed), createdBy ? String(createdBy) : null, Date.now());
  invalidateZoneCache(guildId);
  return getZone(id);
}

export function getZone(zoneId) {
  return hydrate(getDb().prepare('SELECT * FROM kill_zones WHERE id = ?').get(String(zoneId)));
}

export function listZones(guildId) {
  const key = String(guildId);
  const now = Date.now();
  const cached = zoneCache.get(key);
  if (cached && now - cached.at < ZONE_CACHE_MS) return [...cached.zones];

  const zones = getDb()
    .prepare('SELECT * FROM kill_zones WHERE guild_id = ? ORDER BY created_at ASC')
    .all(key)
    .map(hydrate);
  zoneCache.set(key, { at: now, zones });
  return [...zones];
}

export function removeZone(guildId, zoneId) {
  const info = getDb()
    .prepare('DELETE FROM kill_zones WHERE guild_id = ? AND id = ?')
    .run(String(guildId), String(zoneId));
  if (Number(info.changes ?? 0) > 0) invalidateZoneCache(guildId);
  return Number(info.changes ?? 0) > 0;
}

/** Every zone that contains the point. */
export function zonesAt(guildId, point) {
  if (!point || !Number.isFinite(Number(point.x)) || !Number.isFinite(Number(point.z))) return [];
  return listZones(guildId).filter((zone) => zone.shape && withinZone(zone.shape, { x: Number(point.x), z: Number(point.z) }));
}

/** The safe zone at a point, or null. */
export function safeZoneAt(guildId, point) {
  return zonesAt(guildId, point).find((zone) => zone.mode === 'safe') ?? null;
}
