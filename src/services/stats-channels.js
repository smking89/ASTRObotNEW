import { PermissionFlagsBits } from 'discord.js';
import { createLogger } from '../core/logger.js';
import { LIVE_STATS_STALE_MS, liveTotals, syncLiveStats } from './server-live-service.js';
import {
  clearStatsChannelState,
  getStatsChannelState,
  getStatsRenameAt,
  listStatsChannelNames,
  saveStatsChannelName,
  saveStatsRenameAt,
} from '../db/repositories/player-stats.js';
import { queueChannelRename } from './channel-edit-queue.js';
import { getStatsChannelName } from '../db/repositories/player-stats.js';

const log = createLogger('stats');
const lockWarned = new Set();
const POST_PERMISSIONS = [
  'SendMessages',
  'SendMessagesInThreads',
  'CreatePublicThreads',
  'CreatePrivateThreads',
  'AddReactions',
  'AttachFiles',
  'EmbedLinks',
];
const DENY_POST = Object.freeze({
  SendMessages: false,
  SendMessagesInThreads: false,
  CreatePublicThreads: false,
  CreatePrivateThreads: false,
  AddReactions: false,
  AttachFiles: false,
  EmbedLinks: false,
});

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

/**
 * Counts-only channel name, for example "🌐10｜⏰3". The owner wants no words
 * in the live channel names, so the label is dropped after the first rename
 * and the counts alone update the name.
 *
 * No spaces: Discord turns every space in a channel name into a hyphen, so
 * "🌐 10｜⏰ 3" shows as "🌐-10｜⏰-3".
 */
export function statsCounter(players, queue) {
  const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
  return `🌐${count(players)}｜⏰${count(queue)}`.slice(0, 100);
}

/** The name a claimed stats channel gets: the counts and nothing else. */
export function statsChannelName(players, queue) {
  return statsCounter(players, queue);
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
export function claimsStatsChannel(channel, scope, known = null) {
  // After the first rename the name carries only counts, so a stored row is
  // the only proof that the channel is ours. The stored scope wins, so the
  // global and the server loop never rename the same channel.
  if (known) return known.scope === scope;
  return claimsByName(channel, scope);
}

function claimsByName(channel, scope) {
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

/** True for a live player/queue channel, including one already renamed to counts only. */
export function isStatsChannel(channel) {
  if (!channel) return false;
  try {
    if (channel.id && getStatsChannelName(channel.id)) return true;
  } catch {
    // A pre-migration read must not fail a send check.
  }
  return claimsByName(channel, 'regional') || claimsByName(channel, 'global');
}

const hasBit = (flags, bit) => {
  if (typeof flags?.has === 'function') return flags.has(bit);
  if (typeof flags === 'bigint' || typeof flags === 'number') return (BigInt(flags) & bit) === bit;
  if (typeof flags === 'string' && /^\d+$/.test(flags)) return (BigInt(flags) & bit) === bit;
  return false;
};

/** Denies posting for every existing role overwrite without hiding the channel or blocking cleanup. */
export async function ensureStatsChannelReadOnly(channel) {
  const everyoneId = channel?.guild?.roles?.everyone?.id ?? channel?.guild?.id ?? channel?.guildId ?? null;
  const manager = channel?.permissionOverwrites;
  if (!everyoneId || typeof manager?.edit !== 'function') return false;

  const cache = manager.cache ?? new Map();
  const overwriteIds = new Set([String(everyoneId)]);
  for (const id of cache.keys?.() ?? []) overwriteIds.add(String(id));
  for (const id of channel?.parent?.permissionOverwrites?.cache?.keys?.() ?? []) overwriteIds.add(String(id));

  const everyone = cache.get(String(everyoneId));
  const everyoneDenied = overwriteIds.has(String(everyoneId)) && Boolean(everyone) && POST_PERMISSIONS.every((name) => hasBit(everyone.deny, PermissionFlagsBits[name]));
  const everyoneView = hasBit(everyone?.allow, PermissionFlagsBits.ViewChannel) && hasBit(everyone?.allow, PermissionFlagsBits.ReadMessageHistory);
  const othersDenied = [...overwriteIds]
    .filter((id) => id !== String(everyoneId))
    .every((id) => {
      const overwrite = cache.get(id);
      return Boolean(overwrite) && POST_PERMISSIONS.every((name) => hasBit(overwrite.deny, PermissionFlagsBits[name]));
    });
  if (everyoneDenied && everyoneView && othersDenied) return false;

  try {
    await manager.edit(String(everyoneId), { ViewChannel: true, ReadMessageHistory: true, ...DENY_POST }, { reason: 'Stats channels are view only' });
    for (const id of overwriteIds) {
      if (id === String(everyoneId)) continue;
      await manager.edit(id, DENY_POST, { reason: 'Stats channels are view only' });
    }
    lockWarned.delete(String(channel.id));
    return true;
  } catch (error) {
    if (!lockWarned.has(String(channel.id))) {
      lockWarned.add(String(channel.id));
      log.warn(`Could not lock stats channel ${channel.id} to view only: ${error.message}`);
    }
    return false;
  }
}

function statsChannels(guild, scope, known) {
  return [...guild.channels.cache.values()].filter(
    (channel) => channel?.isTextBased?.() && claimsStatsChannel(channel, scope, known.get(String(channel.id)) ?? null),
  );
}

/** Saves the channel id and scope before the label leaves the name. */
function rememberStatsChannel(channel, { guildId, scope }) {
  try {
    saveStatsChannelName({
      channelId: channel.id,
      guildId,
      scope,
      base: statsChannelBase(channel.name) || DEFAULT_STATS_BASE[scope] || DEFAULT_STATS_BASE.regional,
    });
  } catch (error) {
    log.warn(`Could not save the stats channel ${channel.id}: ${error.message}`);
  }
}

/** Removes bot posts from a stats channel, so the channel holds no bot text. */
async function removeOldLine(channel) {
  const saved = getStatsChannelState(channel.id);
  if (saved?.message_id) {
    const message = await channel.messages.fetch(saved.message_id).catch(() => null);
    if (message) await message.delete().catch(() => null);
    clearStatsChannelState(channel.id);
  }

  const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
  if (!recent) return;
  const botId = channel.client?.user?.id ?? null;
  const messages = [...(recent.values?.() ?? [])].filter(
    (message) => (botId ? message.author?.id === botId : message.author?.bot) || LINE.test(String(message.content ?? '').trim()),
  );
  for (const message of messages) await message.delete().catch(() => null);
  clearStatsChannelState(channel.id);
}

async function writeName(channel, text, { guildId, scope }) {
  // Store the channel before the label leaves its name, so the next tick can
  // still find it by id.
  rememberStatsChannel(channel, { guildId, scope });
  // Old posted lines are cleared once per channel, not on every five-second
  // tick: a history fetch per tick was pure REST load.
  if (!cleaned.has(channel.id)) {
    await removeOldLine(channel).catch(() => null);
    cleaned.add(channel.id);
  }
  await ensureStatsChannelReadOnly(channel).catch(() => null);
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
        let known = new Map();
        try {
          known = new Map(listStatsChannelNames(guild.id).map((row) => [String(row.channel_id), row]));
        } catch (error) {
          log.warn(`Could not read the saved stats channels for ${guild.id}: ${error.message}`);
        }
        const regionalChannels = statsChannels(guild, 'regional', known);
        const globalChannels = statsChannels(guild, 'global', known);
        if (!regionalChannels.length && !globalChannels.length) continue;

        const regionalTotals = liveTotals({ guildId: guild.id, staleMs });
        for (const channel of regionalChannels) {
          await writeName(
            channel,
            statsChannelName(regionalTotals.players, regionalTotals.queue),
            { guildId: guild.id, scope: 'regional' },
          );
        }
        // Every matching global channel is updated, not only the first.
        for (const channel of globalChannels) {
          await writeName(
            channel,
            statsChannelName(globalTotals.players, globalTotals.queue),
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
