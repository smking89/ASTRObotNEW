import { createLogger } from '../core/logger.js';
import { getGuild, getGuildSettings } from '../db/repositories/guilds.js';
import { planDefinition } from '../config/plans.js';

const log = createLogger('game-broadcast');

/** How many minutes may pass between two in-game ads. */
export const MIN_BROADCAST_MINUTES = 1;
export const MAX_BROADCAST_MINUTES = 1440;

/**
 * Builds the one-line ad. `{plan}` and `{server}` are filled first, and
 * `includePlan` appends the plan only when the text does not name it already.
 */
export function buildGameBroadcastText({ message, includePlan = false, planLabel = 'Basic', serverName = '' } = {}) {
  let text = String(message ?? '')
    .replaceAll('{plan}', planLabel)
    .replaceAll('{server}', serverName)
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) text = 'Powered by AstroBot';
  if (includePlan && !text.toLowerCase().includes(`${String(planLabel).toLowerCase()} plan`)) {
    text = `${text} · ${planLabel} plan`;
  }
  return text.replaceAll('"', "'").slice(0, 200);
}

/**
 * Sends the owner's ad on its own timer, per connected server. A guild with the
 * switch off is skipped, and a guild with no RCON connection keeps its place.
 */
export function startGameBroadcastLoop({ rconManager, intervalMs = 20_000, now = () => Date.now() } = {}) {
  const lastSent = new Map();
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      for (const connection of rconManager?.connections?.values?.() ?? []) {
        if (!connection?.connected) continue;
        const key = String(connection.guildId);
        const settings = getGuildSettings(key);
        const config = settings?.gameBroadcast;
        if (!config?.enabled) continue;

        const minutes = Math.min(
          MAX_BROADCAST_MINUTES,
          Math.max(MIN_BROADCAST_MINUTES, Number(config.minutes) || 30),
        );
        const at = now();
        if (at - (lastSent.get(key) ?? 0) < minutes * 60_000) continue;
        lastSent.set(key, at);

        const planLabel = planDefinition(getGuild(key)?.plan).label;
        const text = buildGameBroadcastText({
          message: config.message,
          includePlan: Boolean(config.includePlan),
          planLabel,
          serverName: settings.serverName || connection.label || '',
        });
        const reply = await connection.request(`say "${text}"`, 6000).catch(() => null);
        log.info(`In-game ad for ${key}: ${text} -> ${JSON.stringify(String(reply ?? '').slice(0, 120))}`);
      }
    } catch (error) {
      log.warn(`In-game ad tick failed: ${error.message}`);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  log.info(`In-game ads checked every ${Math.round(intervalMs / 1000)}s.`);

  return () => clearInterval(timer);
}
