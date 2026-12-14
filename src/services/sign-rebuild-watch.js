import path from 'node:path';
import { createLogger } from '../core/logger.js';
import { env } from '../config/env.js';
import { createJsonStore } from './zones/zone-store.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { rebuildSavedSigns } from './entity-signs.js';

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

/** The `serverinfo` uptime saved for a server, or null. */
export async function readUptimeState(guildId) {
  const { servers } = await uptimeStore.read();
  const row = (servers ?? []).find((entry) => String(entry.guildId) === String(guildId));
  const value = Number(row?.uptime);
  return Number.isFinite(value) ? value : null;
}

export async function writeUptimeState(guildId, uptime, now = Date.now()) {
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
