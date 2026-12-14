import { getDb } from '../db/index.js';
import { uniqueId } from '../utils/random.js';
import { ValidationError } from '../core/errors.js';
import { withinZone } from './rcon/protection.js';

/**
 * Free-form staff zones. A circle or a polygon is stored as JSON, so staff can
 * cover any shape on the map without a fixed grid.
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

function parseShape(raw) {
  try {
    const shape = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!shape || typeof shape !== 'object') return null;
    if (shape.type === 'circle' && Number.isFinite(Number(shape.radius))) {
      return { type: 'circle', x: Number(shape.x), z: Number(shape.z), radius: Number(shape.radius) };
    }
    if (shape.type === 'polygon' && Array.isArray(shape.points) && shape.points.length >= 3) {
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
  return { ...row, shape: parseShape(row.shape) };
}

export function addZone({ guildId, name, mode = 'safe', shape, createdBy = null }) {
  const label = String(name ?? '').trim();
  if (!label) throw new ValidationError('Give the zone a name.');
  if (!ZONE_MODES.includes(mode)) throw new ValidationError('Zone mode must be safe, pvp or nobuild.');
  const parsed = parseShape(shape);
  if (!parsed) throw new ValidationError('Zone shape needs a circle (x, z, radius) or a polygon of three points or more.');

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
