import { createLogger } from '../core/logger.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { fetchOnlinePlayers } from './link-service.js';
import { playerPose } from './player-pose.js';

const log = createLogger('positions');

/** Latest player positions per guild, filled by the polling loop. */
const cache = new Map();

/** Printpos lookups per tick. Extra players wait for the next tick. */
export const MAX_POSITION_LOOKUPS = 20;
export const POSITION_TTL_MS = 15_000;

function guildCache(guildId) {
  const key = String(guildId);
  let entry = cache.get(key);
  if (!entry) {
    entry = new Map();
    cache.set(key, entry);
  }
  return entry;
}

export function cachePositions({ guildId, players, serverId = null, at = Date.now() }) {
  const entry = guildCache(guildId);
  for (const player of players ?? []) {
    if (!player?.name || !player.position) continue;
    entry.set(player.name.toLowerCase(), {
      name: player.name,
      x: Number(player.position.x),
      y: Number(player.position.y),
      z: Number(player.position.z),
      serverId,
      at,
    });
  }
}

/** Cached position for a name, or null when it is missing or too old. */
export function trackedPosition(guildId, name, maxAgeMs = POSITION_TTL_MS) {
  if (!name) return null;
  const row = cache.get(String(guildId))?.get(String(name).toLowerCase());
  if (!row) return null;
  if (Date.now() - row.at > maxAgeMs) return null;
  return row;
}

/**
 * Polls `playerlist` every few seconds and keeps each gamertag's latest
 * coordinates. It skips a server with no players and respects
 * `killfeed.playerTracking`, so an idle server sends no extra RCON traffic.
 */
export function startPositionTracker({ rconManager, intervalMs = 3000, maxAgeMs = POSITION_TTL_MS, refreshMs = 9000 } = {}) {
  if (!rconManager?.connections) return () => {};

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const connection of rconManager.connections.values()) {
        if (!connection?.connected) continue;
        if (rconManager.onlineCount(connection.serverId) === 0) continue;
        if (!getGuildSettings(connection.guildId)?.killfeed?.playerTracking) continue;

        const players = await fetchOnlinePlayers(connection).catch(() => null);
        if (players?.length) {
          // This console's `playerlist` has no position, so ask `server.printpos`
          // for each player once. Without this the cache stays empty and every
          // position reader (booths, kill distance) sees nothing.
          const located = [];
          let lookups = 0;
          for (const player of players) {
            let position = player.position ?? null;
            // A fresh point is reused, so one player costs a printpos about
            // once every refreshMs instead of on every tick.
            const known = trackedPosition(connection.guildId, player.name, refreshMs);
            if (!position && known) position = { x: known.x, y: known.y, z: known.z };
            if (!position && lookups < MAX_POSITION_LOOKUPS) {
              lookups += 1;
              position = (await playerPose({ connection, gamertag: player.name, serverId: player.serverId }).catch(() => null))?.position ?? null;
            }
            located.push({ ...player, position });
          }
          cachePositions({ guildId: connection.guildId, players: located, serverId: connection.serverId });
          // Drop names that are no longer online, so old points cannot be reused.
          const live = new Set(players.map((player) => player.name.toLowerCase()));
          const entry = guildCache(connection.guildId);
          for (const key of entry.keys()) {
            const row = entry.get(key);
            if (row.serverId === connection.serverId && !live.has(key)) entry.delete(key);
          }
        }
      }
    } catch (error) {
      log.warn(`Position polling failed: ${error.message}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick().catch(() => null);
  log.info(`Player position tracking every ${Math.round(intervalMs / 1000)}s (fresh for ${Math.round(maxAgeMs / 1000)}s).`);

  return () => clearInterval(timer);
}
