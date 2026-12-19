import path from 'node:path';
import { createLogger } from '../core/logger.js';
import { env } from '../config/env.js';
import { createJsonStore } from './zones/zone-store.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { rebuildSavedSigns } from './entity-signs.js';
import { listSigns, rebuildNeonSign } from './zones/neon-signs.js';
import { resetWipeCoordinateData } from './wipe-reset.js';
import { saveGuildMapInfo } from './map-info-service.js';

/**
 * Watches the game-server uptime and puts saved signs back after a restart.
 * The sign code owns the dots; this file owns only the "is it time?" question.
 */

const log = createLogger('sign-rebuild');

/** Last uptime seen per server, so a restart is easy to spot. */
const uptimeStore = createJsonStore({
  file: () => path.join(path.dirname(path.resolve(env.databasePath)), 'sign-rebuild.json'),
  key: 'servers',
  label: 'sign-rebuild',
});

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

/** Reads the map identity from a `serverinfo` reply. */
export function parseServerMap(reply) {
  const raw = typeof reply === 'string' ? reply : JSON.stringify(reply ?? '');
  const seed = /"Seed"\s*:\s*(\d+)/i.exec(raw)?.[1] ?? /\bSeed\b["':=\s]+(\d+)/i.exec(raw)?.[1];
  const worldsize =
    /"WorldSize"\s*:\s*(\d+(?:\.\d+)?)/i.exec(raw)?.[1] ??
    /\bWorldSize\b["':=\s]+(\d+(?:\.\d+)?)/i.exec(raw)?.[1];
  return {
    seed: seed == null ? null : Number(seed),
    worldsize: worldsize == null ? null : Number(worldsize),
  };
}

/** Reads a number from a console command reply such as `server.seed: "1263339660"`. */
export function parseMapCommandValue(reply) {
  const raw = typeof reply === 'string' ? reply : JSON.stringify(reply ?? '');
  const match = /(?:^|[^\d])(\d+(?:\.\d+)?)(?:[^\d]|$)/.exec(raw);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) ? value : null;
}

/** Reads the map identity from `serverinfo`, then asks the console when fields are missing. */
export async function resolveServerMap(connection, info) {
  const map = parseServerMap(info);
  if (map.seed != null && map.worldsize != null) return map;
  const seedReply = map.seed == null ? await connection.request('server.seed', 4000).catch(() => null) : null;
  const sizeReply = map.worldsize == null ? await connection.request('server.worldsize', 4000).catch(() => null) : null;
  return {
    seed: map.seed ?? parseMapCommandValue(seedReply),
    worldsize: map.worldsize ?? parseMapCommandValue(sizeReply),
  };
}

/** True when two known map identities differ. */
export function mapChanged({ previous, current } = {}) {
  if (!previous || !current) return false;
  if (previous.seed != null && current.seed != null && Number(previous.seed) !== Number(current.seed)) return true;
  if (
    previous.worldsize != null &&
    current.worldsize != null &&
    Number(previous.worldsize) !== Number(current.worldsize)
  ) {
    return true;
  }
  return false;
}

export async function readServerState(guildId) {
  const { servers } = await uptimeStore.read();
  return (servers ?? []).find((entry) => String(entry.guildId) === String(guildId)) ?? null;
}

/** The `serverinfo` uptime saved for a server, or null. */
export async function readUptimeState(guildId) {
  const row = await readServerState(guildId);
  const value = Number(row?.uptime);
  return Number.isFinite(value) ? value : null;
}

export async function writeUptimeState(guildId, uptime, now = Date.now(), map = {}) {
  const state = await uptimeStore.read();
  const servers = (state.servers ?? []).filter((entry) => String(entry.guildId) !== String(guildId));
  servers.push({
    guildId: String(guildId),
    name: 'state',
    uptime,
    seed: map?.seed ?? null,
    worldsize: map?.worldsize ?? null,
    seenAt: now,
  });
  await uptimeStore.write({ ...state, servers });
  if (map?.worldsize != null || map?.seed != null) {
    try {
      saveGuildMapInfo({ guildId, worldSize: map.worldsize, seed: map.seed, now });
    } catch (error) {
      log.warn(`Saved map info failed for ${guildId}: ${error.message}`);
    }
  }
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
        const info = await connection.request('serverinfo', 6000).catch(() => null);
        const uptime = parseServerUptime(info);
        if (uptime == null) continue;
        const map = await resolveServerMap(connection, info);

        const state = await readServerState(guildId);
        const previousUptime = Number(state?.uptime);
        const previous = Number.isFinite(previousUptime) ? previousUptime : null;
        if (!serverRestarted({ previous, current: uptime })) {
          await writeUptimeState(guildId, uptime, Date.now(), map);
          continue;
        }

        // A new seed or map size means a wipe: old coordinates are wrong, so
        // saved signs and events are reset instead of rebuilt on the new map.
        const previousMap = state ? { seed: state.seed, worldsize: state.worldsize } : null;
        if (mapChanged({ previous: previousMap, current: map })) {
          const reset = await resetWipeCoordinateData({ guildId });
          log.info(
            `Server ${guildId} changed map (${previousMap.seed ?? '?'} -> ${map.seed ?? '?'}). Reset ${reset.total} saved map item(s); signs and events need new coordinates.`,
          );
          await writeUptimeState(guildId, uptime, Date.now(), map);
          continue;
        }

        // Staff can keep a saved sign down: `/sign autobuild:false`.
        if (getGuildSettings(guildId)?.entitySigns?.autoRebuild === false) {
          await writeUptimeState(guildId, uptime, Date.now(), map);
          continue;
        }

        log.info(`Server ${guildId} started again (uptime ${Math.round(previous)}s -> ${Math.round(uptime)}s). Signs go back up.`);
        const result = await rebuildSavedSigns({ guildId, connection, limit });
        if (result.rebuilt > 0) log.info(`Signs rebuilt for ${guildId}: ${result.rebuilt} sign(s), ${result.dots} dot(s).`);
        if (result.left > 0) log.warn(`${result.left} sign(s) wait for the next check.`);

        // Neon signs are zones and vanish on restart too; recreate them after
        // a normal restart on the same map.
        let neonFailed = 0;
        let neonRebuilt = 0;
        const neonRows = await listSigns({ guildId }).catch(() => []);
        for (const row of neonRows.slice(0, limit)) {
          try {
            const rebuilt = await rebuildNeonSign({ guildId, connection, row });
            if (rebuilt.failures?.length) neonFailed += 1;
            else neonRebuilt += 1;
          } catch (error) {
            neonFailed += 1;
            log.warn(`Neon sign ${row.name} stayed down: ${error.message.slice(0, 160)}`);
          }
        }
        if (neonRebuilt > 0) log.info(`Neon signs rebuilt for ${guildId}: ${neonRebuilt}.`);
        if (result.failed > 0 || neonFailed > 0) {
          log.warn(`${result.failed + neonFailed} sign(s) did not go back up. The next check tries again.`);
          continue;
        }
        await writeUptimeState(guildId, uptime, Date.now(), map);
      }
    } catch (error) {
      log.warn(`Sign rebuild check failed: ${error.message}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  // Check once shortly after boot, after RCON has connected, so the saved map
  // identity is filled without waiting for the first full interval.
  const initial = setTimeout(() => {
    tick().catch((error) => log.warn(`Initial sign rebuild check failed: ${error.message}`));
  }, 10_000);
  initial.unref?.();
  log.info(`Sign rebuild checks every ${Math.round(intervalMs / 1000)}s.`);

  return () => clearInterval(timer);
}
