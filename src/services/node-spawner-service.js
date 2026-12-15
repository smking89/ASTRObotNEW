import { buildEntitySpawnCommand } from '../config/entities.js';
import { ValidationError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { getDb } from '../db/index.js';
import { uniqueId } from '../utils/random.js';
import { sendGameSay } from './action-engine.js';

const log = createLogger('node-spawner');

export const NODE_TYPES = Object.freeze([
  { value: 'stone-ore', label: 'Stone Node' },
  { value: 'metal-ore', label: 'Metal Ore Node' },
  { value: 'sulfur-ore', label: 'Sulfur Ore Node' },
]);
export const NODE_TYPE_VALUES = Object.freeze(NODE_TYPES.map((entry) => entry.value));
export const NODE_SHAPES = Object.freeze(['SINGLE', 'RADIUS', 'RING', 'GRID', 'LINE', 'WALL', 'CYLINDER', 'DOME']);
export const NODE_SIZES = Object.freeze(['SMALL', 'MEDIUM', 'LARGE']);

/** Size presets: footprint, spacing, layers and node counts. */
export const SIZE_PRESETS = Object.freeze({
  SMALL: Object.freeze({
    radius: 5,
    spacing: 2.5,
    layers: 2,
    grid: 3,
    singleStack: 1,
    scatterCount: 10,
    ringCount: 10,
    lineCount: 8,
    wallPerLayer: 5,
    cylinderPerRing: 5,
    domeRingBase: 5,
  }),
  MEDIUM: Object.freeze({
    radius: 12,
    spacing: 3,
    layers: 4,
    grid: 5,
    singleStack: 3,
    scatterCount: 28,
    ringCount: 28,
    lineCount: 24,
    wallPerLayer: 8,
    cylinderPerRing: 7,
    domeRingBase: 8,
  }),
  LARGE: Object.freeze({
    radius: 22,
    spacing: 3.5,
    layers: 6,
    grid: 7,
    singleStack: 5,
    scatterCount: 56,
    ringCount: 56,
    lineCount: 52,
    wallPerLayer: 9,
    cylinderPerRing: 9,
    domeRingBase: 12,
  }),
});

const round2 = (value) => Math.round(Number(value) * 100) / 100;

function parseTypes(raw) {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      value = value.split(',');
    }
  }
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map((entry) => String(entry).toLowerCase().trim()))].filter((entry) =>
    NODE_TYPE_VALUES.includes(entry),
  );
}

function hydrate(row) {
  if (!row) return null;
  const preset = SIZE_PRESETS[row.size] ?? SIZE_PRESETS.MEDIUM;
  return {
    ...row,
    id: String(row.id),
    guildId: String(row.guild_id),
    enabled: Boolean(row.enabled),
    announceInChat: Boolean(row.announce_in_chat),
    intervalMinutes: Math.max(1, Number(row.interval_minutes) || 60),
    allowedNodeTypes: parseTypes(row.allowed_node_types),
    anchor: { x: Number(row.anchor_x), y: Number(row.anchor_y), z: Number(row.anchor_z) },
    preset,
  };
}

/**
 * Builds node coordinates for one shape and size around an anchor point.
 * Pure and deterministic when a seeded rng is passed, except RADIUS scatter.
 */
export function buildNodeFormationPoints({ shape, size = 'MEDIUM', anchor, rng = Math.random } = {}) {
  const shapeKey = String(shape ?? '').toUpperCase();
  const sizeKey = String(size ?? 'MEDIUM').toUpperCase();
  const preset = SIZE_PRESETS[sizeKey];
  if (!NODE_SHAPES.includes(shapeKey)) throw new ValidationError('Unknown node shape.');
  if (!preset) throw new ValidationError('Node size must be SMALL, MEDIUM or LARGE.');
  const cx = Number(anchor?.x);
  const cy = Number(anchor?.y);
  const cz = Number(anchor?.z);
  if (![cx, cy, cz].every(Number.isFinite)) throw new ValidationError('The node anchor needs three coordinates.');

  const points = [];
  const push = (x, y, z) => points.push({ x: round2(x), y: round2(y), z: round2(z) });
  const radius = preset.radius;

  if (shapeKey === 'SINGLE') {
    for (let index = 0; index < preset.singleStack; index += 1) {
      push(cx, cy + index * 1.5, cz);
    }
    return points;
  }

  if (shapeKey === 'RADIUS') {
    for (let index = 0; index < preset.scatterCount; index += 1) {
      const r = radius * Math.sqrt(rng());
      const theta = rng() * Math.PI * 2;
      push(cx + r * Math.cos(theta), cy, cz + r * Math.sin(theta));
    }
    return points;
  }

  if (shapeKey === 'RING') {
    for (let index = 0; index < preset.ringCount; index += 1) {
      const theta = (Math.PI * 2 * index) / preset.ringCount;
      push(cx + radius * Math.cos(theta), cy, cz + radius * Math.sin(theta));
    }
    return points;
  }

  if (shapeKey === 'GRID') {
    const count = preset.grid;
    const offset = ((count - 1) * preset.spacing) / 2;
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        push(cx - offset + col * preset.spacing, cy, cz - offset + row * preset.spacing);
      }
    }
    return points;
  }

  if (shapeKey === 'LINE') {
    const count = preset.lineCount;
    const length = radius;
    for (let index = 0; index < count; index += 1) {
      const t = count === 1 ? 0.5 : index / (count - 1);
      push(cx - length / 2 + t * length, cy, cz);
    }
    return points;
  }

  if (shapeKey === 'WALL') {
    const perLayer = preset.wallPerLayer;
    const length = radius;
    for (let layer = 0; layer < preset.layers; layer += 1) {
      for (let index = 0; index < perLayer; index += 1) {
        const t = perLayer === 1 ? 0.5 : index / (perLayer - 1);
        push(cx - length / 2 + t * length, cy + layer * 1.5, cz);
      }
    }
    return points;
  }

  if (shapeKey === 'CYLINDER') {
    const perRing = preset.cylinderPerRing;
    for (let layer = 0; layer < preset.layers; layer += 1) {
      for (let index = 0; index < perRing; index += 1) {
        const theta = (Math.PI * 2 * index) / perRing;
        push(cx + radius * Math.cos(theta), cy + layer * 1.5, cz + radius * Math.sin(theta));
      }
    }
    return points;
  }

  if (shapeKey === 'DOME') {
    // Concentric rings from phi = 0 up toward pi/2, then the top cap.
    for (let layer = 0; layer < preset.layers; layer += 1) {
      const phi = (Math.PI / 2) * (layer / preset.layers);
      const ringRadius = radius * Math.cos(phi);
      const y = cy + radius * Math.sin(phi);
      const count = Math.max(3, Math.round(preset.domeRingBase * Math.cos(phi)));
      for (let index = 0; index < count; index += 1) {
        const theta = (Math.PI * 2 * index) / count;
        push(cx + ringRadius * Math.cos(theta), y, cz + ringRadius * Math.sin(theta));
      }
    }
    // Top cap closes the shell at phi = pi/2.
    push(cx, cy + radius, cz);
    return points;
  }

  return points;
}

export function listNodeZones(guildId) {
  return getDb()
    .prepare('SELECT * FROM node_zones WHERE guild_id = ? ORDER BY created_at ASC')
    .all(String(guildId))
    .map(hydrate);
}

export function getNodeZone(guildId, idOrName) {
  const wanted = String(idOrName ?? '').trim();
  if (!wanted) return null;
  const row =
    getDb()
      .prepare('SELECT * FROM node_zones WHERE guild_id = ? AND (id = ? OR LOWER(name) = LOWER(?))')
      .get(String(guildId), wanted, wanted) ?? null;
  return hydrate(row);
}

export function createNodeZone({
  guildId,
  name,
  shape,
  size = 'MEDIUM',
  intervalMinutes = 60,
  announceInChat = true,
  allowedNodeTypes = [],
  anchor,
  createdBy = null,
  now = Date.now(),
  enabled = true,
} = {}) {
  const label = String(name ?? '').trim();
  if (!label) throw new ValidationError('Give the node zone a name.');
  if (label.length > 60) throw new ValidationError('The node zone name can have 60 characters at most.');
  const shapeKey = String(shape ?? '').toUpperCase();
  if (!NODE_SHAPES.includes(shapeKey)) throw new ValidationError('Pick a node shape: SINGLE, RADIUS, RING, GRID, LINE, WALL, CYLINDER or DOME.');
  const sizeKey = String(size ?? 'MEDIUM').toUpperCase();
  if (!SIZE_PRESETS[sizeKey]) throw new ValidationError('Pick a node size: SMALL, MEDIUM or LARGE.');
  const minutes = Math.max(1, Math.min(10080, Math.trunc(Number(intervalMinutes) || 60)));
  if (![anchor?.x, anchor?.y, anchor?.z].every((value) => Number.isFinite(Number(value)))) {
    throw new ValidationError('The node zone needs live anchor coordinates.');
  }
  const existing = getNodeZone(guildId, label);
  if (existing) throw new ValidationError(`A node zone named **${existing.name}** already exists in this server.`);
  const types = parseTypes(allowedNodeTypes);
  const id = uniqueId('nzone');
  getDb()
    .prepare(
      `INSERT INTO node_zones
        (id, guild_id, name, shape, size, interval_minutes, announce_in_chat, allowed_node_types,
         anchor_x, anchor_y, anchor_z, enabled, last_spawn_at, next_spawn_at, spawn_count, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    )
    .run(
      id,
      String(guildId),
      label,
      shapeKey,
      sizeKey,
      minutes,
      announceInChat ? 1 : 0,
      JSON.stringify(types),
      Number(anchor.x),
      Number(anchor.y),
      Number(anchor.z),
      enabled ? 1 : 0,
      Number(now),
      Number(now) + minutes * 60_000,
      createdBy ? String(createdBy) : null,
      Number(now),
      Number(now),
    );
  return getNodeZone(guildId, id);
}

export function updateNodeZone(guildId, idOrName, patch = {}) {
  const zone = getNodeZone(guildId, idOrName);
  if (!zone) throw new ValidationError('That node zone does not exist.');
  const next = { ...zone };
  if (patch.enabled !== undefined) next.enabled = Boolean(patch.enabled);
  if (patch.announceInChat !== undefined) next.announceInChat = Boolean(patch.announceInChat);
  if (patch.size !== undefined) {
    const sizeKey = String(patch.size).toUpperCase();
    if (!SIZE_PRESETS[sizeKey]) throw new ValidationError('Node size must be SMALL, MEDIUM or LARGE.');
    next.size = sizeKey;
  }
  if (patch.shape !== undefined) {
    const shapeKey = String(patch.shape).toUpperCase();
    if (!NODE_SHAPES.includes(shapeKey)) throw new ValidationError('Unknown node shape.');
    next.shape = shapeKey;
  }
  if (patch.intervalMinutes !== undefined) {
    next.intervalMinutes = Math.max(1, Math.min(10080, Math.trunc(Number(patch.intervalMinutes) || 60)));
  }
  if (patch.allowedNodeTypes !== undefined) next.allowedNodeTypes = parseTypes(patch.allowedNodeTypes);
  if (patch.anchor !== undefined) {
    if (![patch.anchor?.x, patch.anchor?.y, patch.anchor?.z].every((value) => Number.isFinite(Number(value)))) {
      throw new ValidationError('The node anchor needs three coordinates.');
    }
    next.anchor = { x: Number(patch.anchor.x), y: Number(patch.anchor.y), z: Number(patch.anchor.z) };
  }
  if (patch.resetTimer || patch.anchor !== undefined || patch.intervalMinutes !== undefined) {
    next.last_spawn_at = Number(patch.now ?? Date.now());
    next.next_spawn_at = next.last_spawn_at + next.intervalMinutes * 60_000;
  }
  if (patch.resetTimer && patch.now !== undefined) {
    next.last_spawn_at = Number(patch.now);
    next.next_spawn_at = Number(patch.now) + next.intervalMinutes * 60_000;
  }
  const updatedAt = Number(patch.now ?? Date.now());
  getDb()
    .prepare(
      `UPDATE node_zones SET name = ?, shape = ?, size = ?, interval_minutes = ?, announce_in_chat = ?,
         allowed_node_types = ?, anchor_x = ?, anchor_y = ?, anchor_z = ?, enabled = ?,
         last_spawn_at = ?, next_spawn_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?`,
    )
    .run(
      next.name,
      next.shape,
      next.size,
      next.intervalMinutes,
      next.announceInChat ? 1 : 0,
      JSON.stringify(next.allowedNodeTypes),
      Number(next.anchor.x),
      Number(next.anchor.y),
      Number(next.anchor.z),
      next.enabled ? 1 : 0,
      Number(next.last_spawn_at) || 0,
      Number(next.next_spawn_at) || 0,
      updatedAt,
      String(guildId),
      zone.id,
    );
  return getNodeZone(guildId, zone.id);
}

export function setNodeZoneNodeTypes(guildId, zoneId, types) {
  const list = parseTypes(types);
  if (list.length === 0) throw new ValidationError('Pick at least one node type: stone-ore, metal-ore or sulfur-ore.');
  return updateNodeZone(guildId, zoneId, { allowedNodeTypes: list });
}

export function removeNodeZone(guildId, idOrName) {
  const zone = getNodeZone(guildId, idOrName);
  if (!zone) return false;
  const changes = getDb().prepare('DELETE FROM node_zones WHERE guild_id = ? AND id = ?').run(String(guildId), zone.id).changes;
  return Number(changes ?? 0) > 0;
}

export function clearNodeZones(guildId) {
  const removed = getDb().prepare('DELETE FROM node_zones WHERE guild_id = ?').run(String(guildId)).changes;
  return Number(removed ?? 0);
}

export function resetNodeZoneTimers(guildId, now = Date.now()) {
  const zones = listNodeZones(guildId);
  for (const zone of zones) {
    const nextAt = Number(now) + zone.intervalMinutes * 60_000;
    getDb()
      .prepare('UPDATE node_zones SET last_spawn_at = ?, next_spawn_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?')
      .run(Number(now), nextAt, Number(now), String(guildId), zone.id);
  }
  return zones.length;
}

/** Builds spawn commands for points and picks a random allowed node type for each. */
export function buildNodeSpawnCommands({ points, allowedNodeTypes, rng = Math.random }) {
  const types = parseTypes(allowedNodeTypes);
  if (types.length === 0) throw new ValidationError('Pick at least one node type first.');
  return points.map((point, index) => {
    const pick = types[Math.min(types.length - 1, Math.floor(rng() * types.length))] ?? types[index % types.length];
    return {
      shortname: pick,
      point,
      command: buildEntitySpawnCommand({ shortname: pick, x: point.x, y: point.y, z: point.z }),
    };
  });
}

/** Sends one node spawn batch one command at a time through the 200ms RCON queue. */
export async function executeNodeSpawn({
  connection,
  points,
  allowedNodeTypes,
  rng = Math.random,
  timeoutMs = 6000,
} = {}) {
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');
  const planned = buildNodeSpawnCommands({ points, allowedNodeTypes, rng });
  let spawned = 0;
  const failures = [];
  for (const entry of planned) {
    try {
      const reply = String((await connection.request(entry.command, timeoutMs)) ?? '');
      if (/unknown|not found|invalid|error|could not|couldn't|refused|cannot|can't/i.test(reply)) {
        failures.push({ command: entry.command, reply: reply.slice(0, 160) });
      } else {
        spawned += 1;
      }
    } catch (error) {
      failures.push({ command: entry.command, reply: error.message });
    }
  }
  return { spawned, total: planned.length, failures, commands: planned.map((entry) => entry.command), planned };
}

/** Generates the formation and spawns it for a saved zone. */
export async function spawnNodeZone({ guildId, zone, connection, now = Date.now(), rng = Math.random, announce = true } = {}) {
  const target = typeof zone === 'string' ? getNodeZone(guildId, zone) : zone;
  if (!target) throw new ValidationError('That node zone does not exist.');
  const hydrated = target.preset ? target : hydrate(target);
  const types = hydrated.allowedNodeTypes ?? [];
  if (types.length === 0) throw new ValidationError(`Pick node types for **${hydrated.name}** before it can spawn.`);
  const points = buildNodeFormationPoints({ shape: hydrated.shape, size: hydrated.size, anchor: hydrated.anchor, rng });
  const result = await executeNodeSpawn({ connection, points, allowedNodeTypes: types, rng });
  getDb()
    .prepare(
      'UPDATE node_zones SET last_spawn_at = ?, next_spawn_at = ?, spawn_count = spawn_count + 1, updated_at = ? WHERE guild_id = ? AND id = ?',
    )
    .run(Number(now), Number(now) + hydrated.intervalMinutes * 60_000, Number(now), String(guildId), hydrated.id);
  if (announce && hydrated.announceInChat && connection?.connected) {
    const label = `${hydrated.name} spawned ${result.spawned} node(s).`;
    sendGameSay(connection, label).catch(() => null);
  }
  log.info(`Node zone ${hydrated.name} in ${guildId} spawned ${result.spawned}/${result.total} (${hydrated.shape}/${hydrated.size}).`);
  return { zone: getNodeZone(guildId, hydrated.id), ...result, points, nextSpawnAt: Number(now) + hydrated.intervalMinutes * 60_000 };
}

/** One-off spawn at given coordinates; does not save a zone. */
export async function spawnNodeOneOff({ guildId = null, shape, size = 'MEDIUM', anchor, allowedNodeTypes, connection, rng = Math.random } = {}) {
  const types = parseTypes(allowedNodeTypes);
  if (types.length === 0) throw new ValidationError('Pick at least one node type.');
  const points = buildNodeFormationPoints({ shape, size, anchor, rng });
  const result = await executeNodeSpawn({ connection, points, allowedNodeTypes: types, rng });
  log.info(`One-off node spawn (${shape}/${size})${guildId ? ` in ${guildId}` : ''}: ${result.spawned}/${result.total}.`);
  return { ...result, points, shape: String(shape).toUpperCase(), size: String(size).toUpperCase() };
}

/** Spawns every enabled zone whose next_spawn_at is due. Called every 60 seconds. */
export async function spawnDueNodeZones({ rconManager = null, now = Date.now(), rng = Math.random, limit = 25 } = {}) {
  const rows = getDb()
    .prepare('SELECT * FROM node_zones WHERE enabled = 1 AND next_spawn_at IS NOT NULL AND next_spawn_at <= ? ORDER BY next_spawn_at ASC LIMIT ?')
    .all(Number(now), Number(limit));
  const results = [];
  for (const row of rows) {
    const zone = hydrate(row);
    if (zone.allowedNodeTypes.length === 0) {
      // Do not let a zone without node types block later due zones forever.
      getDb()
        .prepare('UPDATE node_zones SET next_spawn_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?')
        .run(Number(now) + zone.intervalMinutes * 60_000, Number(now), zone.guildId, zone.id);
      continue;
    }
    const connection = rconManager?.connectionFor?.(zone.guildId) ?? null;
    if (!connection?.connected) continue;
    try {
      const result = await spawnNodeZone({ guildId: zone.guildId, zone, connection, now, rng });
      results.push({ zoneId: zone.id, name: zone.name, guildId: zone.guildId, ...result });
    } catch (error) {
      log.warn(`Node zone ${zone.name} in ${zone.guildId} failed: ${error.message}`);
      getDb()
        .prepare('UPDATE node_zones SET next_spawn_at = ?, updated_at = ? WHERE guild_id = ? AND id = ?')
        .run(Number(now) + zone.intervalMinutes * 60_000, Number(now), zone.guildId, zone.id);
    }
  }
  return results;
}

/** Starts the 60-second background node spawner loop. */
export function startNodeSpawnerLoop({ rconManager = null, intervalMs = 60_000, now = () => Date.now() } = {}) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await spawnDueNodeZones({ rconManager, now: now() });
    } catch (error) {
      log.warn(`Node spawner tick failed: ${error.message}`);
    } finally {
      busy = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  const first = setTimeout(tick, 20_000);
  first.unref?.();
  return () => {
    clearInterval(timer);
    clearTimeout(first);
  };
}

/** Temporary store for the /spawn one-off multi-select menu. */
const pendingOneOffs = new Map();

export function createPendingNodeOneOff({ guildId, shape, size, anchor, userId = null, createdAt = Date.now() }) {
  const token = uniqueId('nz').replace(/[^a-z0-9]/gi, '').slice(-12);
  pendingOneOffs.set(token, { guildId, shape, size, anchor, userId, createdAt });
  while (pendingOneOffs.size > 500) {
    const oldest = pendingOneOffs.keys().next().value;
    pendingOneOffs.delete(oldest);
  }
  return token;
}

export function getPendingNodeOneOff(token) {
  const entry = pendingOneOffs.get(String(token ?? '')) ?? null;
  if (!entry) return null;
  if (Date.now() - entry.createdAt > 15 * 60_000) {
    pendingOneOffs.delete(String(token));
    return null;
  }
  return entry;
}

export function consumePendingNodeOneOff(token) {
  const entry = getPendingNodeOneOff(token);
  if (entry) pendingOneOffs.delete(String(token));
  return entry;
}

export function nodeTypeLabel(value) {
  return NODE_TYPES.find((entry) => entry.value === value)?.label ?? value;
}

export function nodeSpawnerSummary(zone) {
  return `**${zone.name}** · ${zone.shape} / ${zone.size} · every **${zone.intervalMinutes} min** · ${zone.enabled ? 'on' : 'off'} · types: ${
    zone.allowedNodeTypes.length > 0 ? zone.allowedNodeTypes.join(', ') : 'not set'
  } · anchor (${Math.round(zone.anchor.x)}, ${Math.round(zone.anchor.y)}, ${Math.round(zone.anchor.z)})`;
}
