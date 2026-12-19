import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../config/env.js';
import { getDb } from '../db/index.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('wipe-reset');

/**
 * Saved coordinate data does not survive a map wipe: the map seed changes, so
 * old signs, zones, booths, domes, ORP bases, spawn points and homes point at
 * empty ground. These files hold one array per feature under the key below.
 */
const COORDINATE_FILES = Object.freeze([
  ['entity-signs.json', 'signs', 'signs'],
  ['signs.json', 'signs', 'neon signs'],
  ['protects.json', 'protects', 'protect boxes'],
  ['arena-zones.json', 'arenas', 'arenas'],
  ['booths.json', 'booths', 'booths'],
  ['booth-grid.json', 'grids', 'booth grids'],
  ['portals.json', 'domes', 'portal domes'],
  ['orp-zones.json', 'zones', 'ORP zones'],
  ['spawn-points.json', 'points', 'spawn points'],
]);

const dataDir = () => path.dirname(path.resolve(env.databasePath));

async function clearJsonRows(fileName, key, guildId) {
  const target = path.join(dataDir(), fileName);
  let parsed;
  try {
    parsed = JSON.parse(await readFile(target, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return 0;
    log.warn(`${fileName} was not reset: ${error.message}`);
    return 0;
  }
  if (!parsed || !Array.isArray(parsed[key])) return 0;
  const before = parsed[key].length;
  const rows = parsed[key].filter((row) => String(row?.guildId ?? '') !== String(guildId));
  const removed = before - rows.length;
  if (removed === 0) return 0;

  await mkdir(path.dirname(target), { recursive: true });
  const temp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  await writeFile(temp, `${JSON.stringify({ ...parsed, [key]: rows }, null, 2)}\n`, 'utf8');
  await rename(temp, target);
  return removed;
}

/** Clears the saved map coordinates and active coordinate events for one guild. */
export async function resetWipeCoordinateData({ guildId } = {}) {
  const scope = String(guildId ?? '');
  if (!scope) return { total: 0, cleared: {}, errors: [] };
  const cleared = {};
  const errors = [];

  for (const [fileName, key, label] of COORDINATE_FILES) {
    try {
      const removed = await clearJsonRows(fileName, key, scope);
      if (removed > 0) cleared[label] = removed;
    } catch (error) {
      errors.push(`${label}: ${error.message}`);
      log.warn(`${fileName} could not be reset: ${error.message}`);
    }
  }

  try {
    const db = getDb();
    const tables = [
      ['kill zones', 'DELETE FROM kill_zones WHERE guild_id = ?'],
      ['player homes', 'DELETE FROM player_homes WHERE guild_id = ?'],
      ['war map zones', 'DELETE FROM war_map_zones WHERE guild_id = ?'],
      ['danger points', 'DELETE FROM danger_points WHERE guild_id = ?'],
    ];
    for (const [label, sql] of tables) {
      try {
        const info = db.prepare(sql).run(scope);
        const removed = Number(info.changes ?? 0);
        if (removed > 0) cleared[label] = removed;
      } catch (error) {
        errors.push(`${label}: ${error.message}`);
      }
    }
    try {
      const info = db
        .prepare("UPDATE auto_events SET status = 'done', winner_id = NULL WHERE guild_id = ? AND status IN ('open', 'closing')")
        .run(scope);
      const removed = Number(info.changes ?? 0);
      if (removed > 0) cleared['active events'] = removed;
    } catch (error) {
      errors.push(`active events: ${error.message}`);
    }
  } catch (error) {
    errors.push(`database: ${error.message}`);
  }

  try {
    const { refundVisitContractsOnWipe } = await import('./contract-service.js');
    const closed = refundVisitContractsOnWipe({ guildId: scope });
    if (closed > 0) cleared['visit contracts'] = closed;
  } catch (error) {
    errors.push(`visit contracts: ${error.message}`);
  }

  try {
    const { endTheBoothRound } = await import('./the-booth-service.js');
    const ended = endTheBoothRound(scope);
    if (ended) cleared['active game rounds'] = 1;
  } catch (error) {
    errors.push(`game rounds: ${error.message}`);
  }

  const total = Object.values(cleared).reduce((sum, count) => sum + count, 0);
  if (total > 0) log.info(`Reset ${total} saved map item(s) for guild ${scope}.`);
  return { total, cleared, errors };
}
