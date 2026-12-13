import { createLogger } from '../core/logger.js';
import { LIVE_STATS_STALE_MS, liveTotals, syncLiveStats } from './server-live-service.js';
import { clearStatsChannelState, getStatsChannelState, getStatsRenameAt, saveStatsRenameAt } from '../db/repositories/player-stats.js';
import { queueChannelRename } from './channel-edit-queue.js';

const log = createLogger('stats');

/** The old posted line, kept so it can be found and removed. */
const LINE = /^🌐\s*\d+\s*｜\s*⏰\s*\d+$/u;
/**
 * Counter prefix: the plain "3-online-1-queue" form, plus the old emoji form
 * "🌐3｜⏰1" that a live channel may still carry until the next rename.
 */
const PREFIX = /^(?:\d+-online-\d+-queue|🌐[-\s]*\d*[-\s]*[｜|][-\s]*⏰[-\s]*\d*)/u;
/** Label used when the suffix was lost in an earlier rename. */
export const DEFAULT_STATS_BASE = Object.freeze({
  global: 'global-players-queue',
  regional: 'players-queue',
});

/** Discord allows two channel renames per ten minutes. */
export const RENAME_MIN_MS = 10 * 60_000;
const lastRename = new Map();
/** Channels whose old posted line was already removed in this process. */
const cleaned = new Set();

export function statsLine(players, queue) {
  return `${Math.max(0, Math.floor(players))}-online-${Math.max(0, Math.floor(queue))}-queue`;
}

/**
 * Keeps the channel label and puts the live counts in front of it. A channel
 * that only carries the counts ("🌐0｜⏰0") gets the default label back, so a
 * name lost in an earlier rename repairs itself.
 */
export function statsChannelName(players, queue, currentName, { scope = 'regional' } = {}) {
  const base = statsChannelBase(currentName);
  const label = base || DEFAULT_STATS_BASE[scope] || DEFAULT_STATS_BASE.regional;
  return `${statsLine(players, queue)}・${label}`.slice(0, 100);
}

/** Server icons and names often use styled letters ("𝐆𝐋𝐎𝐁𝐀𝐋"); NFKC maps them to ASCII. */
const plain = (value) => String(value ?? '').normalize('NFKC');

/** The channel label without the counts: "🌐3｜⏰1・players-queue" -> "players-queue". */
export function statsChannelBase(name) {
  return String(name ?? '')
    .replace(PREFIX, '')
    .replace(/^\s*・\s*/u, '')
    .trim();
}

/**
 * Decides whether a stats channel is the global one. A bare "🌐0｜⏰0" keeps no
 * scope in its name, so the parent category decides instead.
 */
export function isGlobalStats(channel, name = channel?.name) {
  // The prefix keeps its full-width bar, so test it on the raw name. NFKC is
  // only for the styled letters in the label and category name.
  const raw = String(name ?? '');
  const base = statsChannelBase(raw);
  if (/global|network/i.test(plain(base || raw))) return true;
  // A bare counter keeps no scope in its name, so the parent decides.
  if (PREFIX.test(raw) && !base) {
    return /global|network/i.test(plain(channel?.parent?.name));
  }
  return false;
}

/**
 * True when this loop owns the channel.
 *
 * A channel is only claimed when its label names a players/queue board, or
 * when it carries the counts alone inside the matching category. A player
 * channel such as "🌐 5｜⏰ 2・general" is never renamed.
 */
export function claimsStatsChannel(channel, scope) {
  const name = String(channel?.name ?? '');
  const base = statsChannelBase(name);
  const global = isGlobalStats(channel, name);
  if (scope === 'global' ? !global : global) return false;
  if (/player/i.test(base) && /queue/i.test(base)) return true;
  if (PREFIX.test(name) && !base) {
    // A bare counter is only ours inside a status/server category. Without
    // that guard a player channel called "🌐0｜⏰0" in any category would be
    // renamed by the loop.
    const parent = plain(channel?.parent?.name);
    if (scope === 'global') return /global|network/i.test(parent);
    return /rust|server|status|queue/i.test(parent);
  }
  return false;
}

function statsChannels(guild, scope) {
  return [...guild.channels.cache.values()].filter(
    (channel) => channel?.isTextBased?.() && claimsStatsChannel(channel, scope),
  );
}

/** Removes the old stats message, so the channel holds no bot text. */
async function removeOldLine(channel) {
  const saved = getStatsChannelState(channel.id);
  if (saved?.message_id) {
    const message = await channel.messages.fetch(saved.message_id).catch(() => null);
    if (message) await message.delete().catch(() => null);
    clearStatsChannelState(channel.id);
    return;
  }

  const recent = await channel.messages.fetch({ limit: 20 }).catch(() => null);
  const old = recent?.find?.(
    (message) => message.author?.id === channel.client?.user?.id && LINE.test(String(message.content ?? '').trim()),
  );
  if (old) await old.delete().catch(() => null);
}

async function writeName(channel, text, { guildId, scope }) {
  // Old posted lines are cleared once per channel, not on every five-second
  // tick: a history fetch per tick was pure REST load.
  if (!cleaned.has(channel.id)) {
    await removeOldLine(channel).catch(() => null);
    cleaned.add(channel.id);
  }
  if (!text || channel.name === text) return;

  // The cap must survive a restart: without the stored time, a quick restart
  // could rename twice inside the ten-minute window.
  const last = Math.max(lastRename.get(channel.id) ?? 0, getStatsRenameAt(channel.id));
  if (Date.now() - last < RENAME_MIN_MS) return;

  try {
    await queueChannelRename(channel, text);
    log.info(`Stats channel ${scope} name -> ${text}`);
  } catch (error) {
    log.warn(`Stats channel rename failed for ${channel.id}: ${error.message}`);
  } finally {
    // Record the attempt on failure too, so a rate limit or a missing
    // permission does not retry on every tick.
    lastRename.set(channel.id, Date.now());
    try {
      saveStatsRenameAt(channel.id);
    } catch {
      // The memory gate still protects this process.
    }
  }
}

/**
 * Live population in the global and server players/queue channel names.
 *
 * The counts come from RCON `serverinfo` snapshots in `server_live_stats`.
 * Discord rate-limits channel renames, so a name changes at most once every
 * ten minutes, and only when the counts differ. No message or embed is posted.
 */
export function startStatsChannelsLoop(
  client,
  { rconManager = null, intervalMs = 60_000, staleMs = LIVE_STATS_STALE_MS } = {},
) {
  if (!client) return () => {};

  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;

    try {
      if (rconManager) {
        try {
          syncLiveStats(rconManager);
        } catch (error) {
          log.warn('Live stats sync failed', error);
        }
      }

      const globalTotals = liveTotals({ staleMs });
      for (const guild of client.guilds.cache.values()) {
        const regionalChannels = statsChannels(guild, 'regional');
        const globalChannels = statsChannels(guild, 'global');
        if (!regionalChannels.length && !globalChannels.length) continue;

        const regionalTotals = liveTotals({ guildId: guild.id, staleMs });
        for (const channel of regionalChannels) {
          await writeName(
            channel,
            statsChannelName(regionalTotals.players, regionalTotals.queue, channel.name, { scope: 'regional' }),
            { guildId: guild.id, scope: 'regional' },
          );
        }
        // Every matching global channel is updated, not only the first.
        for (const channel of globalChannels) {
          await writeName(
            channel,
            statsChannelName(globalTotals.players, globalTotals.queue, channel.name, { scope: 'global' }),
            { guildId: guild.id, scope: 'global' },
          );
        }
      }
    } catch (error) {
      log.warn('Stats channel update failed', error);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick().catch(() => null);
  log.info(
    `Live stats checked every ${Math.round(intervalMs / 1000)}s; names change at most once per ${RENAME_MIN_MS / 60_000} min per channel.`,
  );

  return () => clearInterval(timer);
}
