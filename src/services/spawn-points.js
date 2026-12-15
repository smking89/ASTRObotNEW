import path from 'node:path';
import { env } from '../config/env.js';
import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { buildEntitySpawnCommand, entitySpawnSucceeded, findSpawnEntity } from '../config/entities.js';
import { createJsonStore } from './zones/zone-store.js';
import { queueZoneCommand, zoneReplyText } from './zones/zone-queue.js';
import { positionForLinkedUser, positionForUser } from './player-pose.js';
import { postAdminSpawn } from './activity-feeds.js';

const log = createLogger('spawn-points');

/** Saved spawn points, repeated by the background loop. */

export const MIN_EVERY_MINUTES = 1;
export const MAX_EVERY_MINUTES = 1440;
export const MAX_SPAWN_AMOUNT = 10;
export const MAX_SPAWN_NAME = 20;

const store = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'spawn-points.json'),
  key: 'points',
  label: 'spawn-points',
});

export const readSpawnPoints = store.read;
const writeSpawnPoints = store.write;

// One writer at a time: the 30 s loop and a command must not overwrite each
// other between the read and the write.
let storeChain = Promise.resolve();
function withStore(task) {
  const run = storeChain.then(task);
  storeChain = run.catch(() => null);
  return run;
}

export function cleanSpawnName(value) {
  const name = String(value ?? '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, MAX_SPAWN_NAME);
  if (!name) throw new ValidationError('The saved spawn needs a name.');
  if (!/^[A-Za-z0-9]/.test(name)) throw new ValidationError('The name must start with a letter or number.');
  return name;
}

export function everyMinutes(value) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes < MIN_EVERY_MINUTES || minutes > MAX_EVERY_MINUTES) {
    throw new ValidationError(`Repeat time must be ${MIN_EVERY_MINUTES} to ${MAX_EVERY_MINUTES} minutes.`);
  }
  return Math.round(minutes);
}

export function spawnAmount(value) {
  const amount = Number(value) || 1;
  if (!Number.isFinite(amount) || amount < 1 || amount > MAX_SPAWN_AMOUNT) {
    throw new ValidationError(`Amount must be 1 to ${MAX_SPAWN_AMOUNT}.`);
  }
  return Math.trunc(amount);
}

/** Adds a point, or updates the row with the same name on this server. */
export async function saveSpawnPoint({
  guildId,
  name,
  shortname,
  amount = 1,
  minutes,
  x,
  y,
  z,
  now = () => Date.now(),
}) {
  const entity = findSpawnEntity(shortname);
  if (!entity) throw new ValidationError('That entity is not on the list.');
  const safe = cleanSpawnName(name);
  const repeat = everyMinutes(minutes);
  const count = spawnAmount(amount);
  if (![x, y, z].every((value) => Number.isFinite(Number(value)))) {
    throw new ValidationError('The saved point needs a position.');
  }

  return withStore(async () => {
    const state = await readSpawnPoints();
    const entry = {
      name: safe,
      guildId: String(guildId),
      shortname: entity.shortname,
      entityName: entity.name,
      amount: count,
      everyMinutes: repeat,
      x: Number(x),
      y: Number(y),
      z: Number(z),
      lastRun: now(),
    };
    const index = state.points.findIndex(
      (point) => String(point.guildId) === String(guildId) && point.name.toLowerCase() === safe.toLowerCase(),
    );
    if (index >= 0) state.points[index] = { ...state.points[index], ...entry };
    else state.points.push({ ...entry, createdAt: now() });
    await writeSpawnPoints(state);
    log.info(`Saved spawn point ${safe}: ${count} × ${entity.name} every ${repeat} min.`);
    return entry;
  });
}

export async function removeSpawnPoint({ guildId, name }) {
  const safe = cleanSpawnName(name);
  return withStore(async () => {
    const state = await readSpawnPoints();
    const before = state.points.length;
    state.points = state.points.filter(
      (point) => !(String(point.guildId) === String(guildId) && point.name.toLowerCase() === safe.toLowerCase()),
    );
    if (state.points.length === before) throw new ValidationError(`There is no spawn point named **${safe}**.`);
    await writeSpawnPoints(state);
    return safe;
  });
}

export async function listSpawnPoints({ guildId }) {
  return (await readSpawnPoints()).points.filter((point) => String(point.guildId) === String(guildId));
}

/**
 * Spawns one entity type at the linked player's live position. The caller gives
 * the amount; the console reply is returned so a refusal stays visible.
 */
export async function spawnEntityAtStaff({
  guildId,
  userId,
  connection,
  shortname,
  amount = 1,
  targetUserId = null,
  client = null,
  actorId = null,
  actorName = null,
  source = 'Spawn command',
}) {
  const entity = findSpawnEntity(shortname);
  if (!entity) throw new ValidationError('Pick an entity from the list.');
  if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

  // No coordinates are typed: the bot reads the staff member's live position,
  // or the live position of the linked member staff picked.
  const pose = targetUserId
    ? await positionForLinkedUser({ guildId, connection, userId: targetUserId })
    : await positionForUser({ guildId, userId, connection });
  const command = buildEntitySpawnCommand({ shortname: entity.shortname, ...pose.position });
  const runs = spawnAmount(amount);

  let spawned = 0;
  let lastReply = '';
  const ids = [];
  for (let index = 0; index < runs; index += 1) {
    try {
      lastReply = zoneReplyText(await queueZoneCommand(guildId, connection, command));
      if (!entitySpawnSucceeded(lastReply)) break;
      spawned += 1;
      // `server spawned bear[2480363] at (...)` gives the id that `entid kill` needs.
      const id = String(lastReply ?? '').match(/\[(\d+)\]/)?.[1] ?? null;
      if (id) ids.push(id);
    } catch (error) {
      lastReply = error.message;
      break;
    }
  }

  if (spawned > 0) {
    await postAdminSpawn({
      client,
      guildId,
      actorId: actorId ?? userId,
      actorName,
      entityName: entity.name,
      spawned,
      amount: runs,
      position: pose.position,
      serverLabel: connection.label ?? null,
      targetName: targetUserId ? pose.gamertag ?? null : null,
      source,
    });
  }

  return { entity, pose, command, spawned, lastReply, ids, amount: runs };
}

/**
 * Spawns every point that is due. A point with no connected server keeps its
 * place, so nothing is lost while the game server is offline.
 */
export async function runDueSpawnPoints({ rconManager, client = null, now = () => Date.now() } = {}) {
  return withStore(async () => {
    const state = await readSpawnPoints();
    if (state.points.length === 0) return 0;

    let changed = false;
    let spawned = 0;
    for (const point of state.points) {
      const connection = rconManager?.connectionFor?.(point.guildId);
      if (!connection?.connected) continue;
      const repeatMs = Math.max(MIN_EVERY_MINUTES, Number(point.everyMinutes) || 60) * 60_000;
      if (now() - Number(point.lastRun ?? 0) < repeatMs) continue;

      const command = buildEntitySpawnCommand({ shortname: point.shortname, x: point.x, y: point.y, z: point.z });
      let sent = 0;
      for (let index = 0; index < Math.max(1, Number(point.amount) || 1); index += 1) {
        try {
          const reply = zoneReplyText(await queueZoneCommand(point.guildId, connection, command));
          if (!entitySpawnSucceeded(reply)) {
            log.warn(`Spawn point ${point.name} refused: ${String(reply ?? 'no reply').slice(0, 160)}`);
            break;
          }
          spawned += 1;
          sent += 1;
        } catch (error) {
          log.warn(`Spawn point ${point.name} failed: ${error.message}`);
          break;
        }
      }
      point.lastRun = now();
      changed = true;
      if (sent > 0) {
        log.info(`Spawn point ${point.name}: ${sent} × ${point.entityName}.`);
        await postAdminSpawn({
          client,
          guildId: point.guildId,
          actorName: 'Repeating spawn',
          entityName: point.entityName,
          spawned: sent,
          amount: point.amount,
          position: point,
          serverLabel: connection.label ?? null,
          source: 'Repeating spawn',
          repeatName: point.name,
          repeatMinutes: point.everyMinutes,
        });
      }
    }

    if (changed) await writeSpawnPoints(state);
    return spawned;
  });
}

export function startSpawnPointLoop({ rconManager, client = null, intervalMs = 30_000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runDueSpawnPoints({ rconManager, client });
    } catch (error) {
      log.warn(`Spawn point tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  log.info(`Repeating spawns checked every ${Math.round(intervalMs / 1000)}s.`);

  return () => clearInterval(timer);
}

export function spawnPointsFilePath() {
  return store.path();
}
