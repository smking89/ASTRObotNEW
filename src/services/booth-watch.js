import { createLogger } from '../core/logger.js';
import { listEnabledServers } from '../db/repositories/servers.js';
import { listBooths, refreshBoothMessages, sweepBooths } from './zones/box-booths.js';

const log = createLogger('booth-watch');

/**
 * Booth entry, leave and return run from live positions, not from chat
 * markers, so the zone message holds only the words staff typed.
 *
 * Every tick checks only players the position tracker saw near a box, so an
 * empty server costs no console commands.
 */
export function startBoothWatch({ rconManager = null, intervalMs = 2_500 } = {}) {
  if (!rconManager) return () => {};
  let running = false;
  // On the first tick, mark who is already inside without running their entry
  // action, so a restart does not hand out a kit again to a standing player.
  let seedOnly = true;
  // Booths made before the marker left chat get their text rewritten once per
  // boot, so a server with many old booths cleans itself without staff clicks.
  const cleaned = new Set();

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const server of listEnabledServers()) {
        const connection = rconManager.connectionFor(server.guild_id);
        if (!connection?.connected) continue;
        for (const booth of await listBooths({ guildId: server.guild_id })) {
          const key = `${server.guild_id}:${booth.name.toLowerCase()}`;
          if (cleaned.has(key)) continue;
          cleaned.add(key);
          await refreshBoothMessages({ guildId: server.guild_id, connection, booth }).catch(() => null);
        }
        await sweepBooths({ guildId: server.guild_id, connection, seedOnly });
      }
      seedOnly = false;
    } catch (error) {
      log.warn(`Booth watch failed: ${error.message}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  log.info(`Booth watch every ${Math.round(intervalMs / 1000)}s (positions, no chat marker).`);
  return () => clearInterval(timer);
}
