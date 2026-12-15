import { createLogger } from '../core/logger.js';
import { listEnabledServers } from '../db/repositories/servers.js';
import { fetchOnlinePlayers } from './link-service.js';
import { playerPose } from './player-pose.js';
import { trackedPosition } from './position-tracker.js';
import {
  arenaAtPosition,
  arenaTimerSeconds,
  finishArenaMatch,
  formatArenaTimer,
  listArenas,
  refreshArenaPopup,
  setArenaOccupants,
} from './zones/arena-zones.js';

/** Seconds between popup rewrites while a match countdown runs. */
const TIMER_POPUP_INTERVAL = 10_000;

const log = createLogger('arena-watch');

/** Console lookups per tick, shared by every arena in one guild. */
export const ARENA_POSITION_BUDGET = 8;

/**
 * Arena entry watch.
 *
 * The lobby zone shows its own popup when a player walks in, but the count and
 * the state in that text come from this loop. It reads live positions, keeps the
 * occupant list per arena and rewrites the zone text only when someone enters or
 * leaves, so an empty server costs one position list and no zone commands.
 */
export function startArenaWatch({ rconManager = null, intervalMs = 2_500 } = {}) {
  if (!rconManager) return () => {};
  let running = false;
  const timerShown = new Map();

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const server of listEnabledServers()) {
        const connection = rconManager.connectionFor(server.guild_id);
        if (!connection?.connected) continue;

        const arenas = await listArenas({ guildId: server.guild_id });
        if (arenas.length === 0) continue;

        const players = (await fetchOnlinePlayers(connection).catch(() => null)) ?? [];
        const points = new Map();
        let budget = ARENA_POSITION_BUDGET;

        for (const listed of arenas) {
          const key = `${server.guild_id}:${listed.name}`;
          let arena = listed;

          // The match timer runs even when nobody is online. When it ends, the
          // lobby opens again and the popup goes back to OPEN.
          if (arena.status === 'live' && Number(arena.matchEndsAt) <= Date.now()) {
            try {
              arena = await finishArenaMatch({ guildId: server.guild_id, connection, arena });
              timerShown.delete(key);
              log.info(`Arena ${arena.name} match ended; lobby open again.`);
            } catch (error) {
              log.warn(`Arena ${arena.name} reopen failed: ${error.message}`);
            }
          }

          if (players.length === 0) {
            if (arena.status !== 'live') timerShown.delete(key);
            continue;
          }

          const inside = [];
          for (const player of players) {
            let point = points.get(player.name) ?? player.position ?? trackedPosition(server.guild_id, player.name) ?? null;
            if (!point && budget > 0) {
              budget -= 1;
              point = (await playerPose({ connection, gamertag: player.name, serverId: player.serverId }).catch(() => null))?.position ?? null;
            }
            if (point) points.set(player.name, point);
            if (point && arenaAtPosition(arena, point)) inside.push(player.name);
          }

          let timerDue = false;
          if (arena.status === 'live') {
            const label = formatArenaTimer(arenaTimerSeconds(arena));
            const shown = timerShown.get(key);
            if (!shown || (shown.label !== label && Date.now() - shown.at >= TIMER_POPUP_INTERVAL)) timerDue = true;
          } else {
            timerShown.delete(key);
          }

          const { arena: next, entered, left } = await setArenaOccupants({
            guildId: server.guild_id,
            name: arena.name,
            gamertags: inside,
          });
          if (!next) continue;
          if (entered.length === 0 && left.length === 0 && !timerDue) continue;

          await refreshArenaPopup({ guildId: server.guild_id, connection, arena: next });
          if (next.status === 'live') {
            timerShown.set(key, { label: formatArenaTimer(arenaTimerSeconds(next)), at: Date.now() });
          }
          if (entered.length > 0 || left.length > 0) {
            log.info(
              `Arena ${arena.name}: ${inside.length}/${next.maxPlayers} in the lobby` +
                `${entered.length ? ` · in ${entered.join(', ')}` : ''}${left.length ? ` · out ${left.join(', ')}` : ''}.`,
            );
          }
        }
      }
    } catch (error) {
      log.warn(`Arena watch failed: ${error.message}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick().catch(() => null);
  log.info(`Arena watch every ${Math.round(intervalMs / 1000)}s (live positions, zone popup kept current).`);
  return () => clearInterval(timer);
}
