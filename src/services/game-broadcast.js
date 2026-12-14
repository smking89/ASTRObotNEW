import { createLogger } from '../core/logger.js';
import { getGuild, getGuildSettings } from '../db/repositories/guilds.js';
import { planDefinition } from '../config/plans.js';

const log = createLogger('game-broadcast');

/** How many minutes may pass between two in-game ads. */
export const MIN_BROADCAST_MINUTES = 1;
export const MAX_BROADCAST_MINUTES = 1440;
/** The first ad comes this long after boot, then the normal interval. */
export const FIRST_AD_DELAY_MINUTES = 1;

/** Back-dated clock so the first ad is due `FIRST_AD_DELAY_MINUTES` from now. */
export function firstAdLastSent({ minutes, at }) {
  const firstDelay = Math.min(FIRST_AD_DELAY_MINUTES, minutes);
  return at - (minutes - firstDelay) * 60_000;
}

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
  if (includePlan && !text.toLowerCase().includes(String(planLabel).toLowerCase())) {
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
        // A boot or a restart must not send the ad at once. Set the clock back so
        // the first ad comes FIRST_AD_DELAY_MINUTES from now, then the normal
        // interval. Waiting one full interval here meant a restart loop never
        // sent an ad at all.
        if (!lastSent.has(key)) {
          lastSent.set(key, firstAdLastSent({ minutes, at }));
          continue;
        }
        if (at - lastSent.get(key) < minutes * 60_000) continue;
        lastSent.set(key, at);

        const planLabel = planDefinition(getGuild(key)?.plan).label;
        const text = buildGameBroadcastText({
          message: config.message,
          includePlan: Boolean(config.includePlan),
          planLabel,
          serverName: settings.serverName || connection.label || '',
        });
        // No quotes: this console prints them as part of the line.
        const reply = await connection.request(`say ${String(text).replaceAll('"', "'").slice(0, 220)}`, 6000).catch(() => null);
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
