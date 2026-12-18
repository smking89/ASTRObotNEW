import { PermissionFlagsBits } from 'discord.js';
import { createLogger } from '../core/logger.js';
import { LIVE_STATS_STALE_MS, liveTotals, syncLiveStats } from './server-live-service.js';
import {
  clearStatsChannelState,
  getStatsChannelState,
  getStatsRenameHistory,
  listStatsChannelNames,
  pruneStaleStatsChannels,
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
const COUNT_LINE = '🌐[\\s-]*\\d+[\\s-]*(?:[｜|]|-+)[\\s-]*⏰\\uFE0F?[\\s-]*\\d+';
const LINE = new RegExp(`^${COUNT_LINE}$`, 'u');
/**
 * Counter prefix: the plain "3-online-1-queue" form, the compact
 * "🌐10｜⏰️3" form, the older spaced form and its Discord-rendered hyphen
 * forms, so a live channel keeps its label through the first rename.
 * A leading SVG icon prefix is stripped before the match.
 */
const COUNT_PREFIX = '🌐[\\s-]*\\d*[\\s-]*(?:[｜|]|-+)[\\s-]*⏰\\uFE0F?[\\s-]*\\d*';
const PREFIX = new RegExp(`^(?:\\d+-online-\\d+-queue|${COUNT_PREFIX})`, 'u');
const stripIconPrefix = (name) =>
  String(name ?? '').replace(
    /^(?:(?:<a?:[A-Za-z0-9_~]+:\d+>|astro_[A-Za-z0-9_~]+?\d{10,})[\s・|｜\-–—:]*)+/u,
    '',
  );
/** Label used when the suffix was lost in an earlier rename. */
export const DEFAULT_STATS_BASE = Object.freeze({
  global: 'global-players-queue',
  regional: 'players-queue',
});

/** Discord allows two channel renames per ten minutes. */
export const RENAME_WINDOW_MS = 10 * 60_000;
export const RENAME_MAX_PER_WINDOW = 2;
// Kept for older callers; a single rename still waits inside the window.
export const RENAME_MIN_MS = RENAME_WINDOW_MS;
const renameHistory = new Map();
/** Channels whose old posted line was already removed in this process. */
const cleaned = new Set();

/**
 * Live counter text, for example "10-online-3-queue". The numbers come from
 * the latest RCON `serverinfo` snapshot; the label is dropped after the first
 * rename so only the live counts stay in the title. No emoji and no spaces.
 */
export function statsCounter(players, queue) {
  const count = (value) => Math.max(0, Math.floor(Number(value) || 0));
  return `${count(players)}-online-${count(queue)}-queue`.slice(0, 100);
}

/** The name a claimed stats channel gets: the live counts only. */
export function statsChannelName(players, queue) {
  return statsCounter(players, queue);
}

/** Server icons and names often use styled letters ("𝐆𝐋𝐎𝐁𝐀𝐋"); NFKC maps them to ASCII. */
const plain = (value) => String(value ?? '').normalize('NFKC');

/** The channel label without the icon prefix and counts: "...・players-queue" -> "players-queue". */
export function statsChannelBase(name) {
  return stripIconPrefix(name)
    .replace(PREFIX, '')
    .replace(/^[\s・-]+/u, '')
    .trim();
}

/** Converts an old emoji count-only name to the plain counter name, or null. */
export function convertLegacyStatsName(name) {
  const plain = stripIconPrefix(name);
  if (!PREFIX.test(plain) || statsChannelBase(name)) return null;
  const numbers = plain.match(/\d+/g) ?? [];
  if (numbers.length < 2) return null;
  const next = statsCounter(numbers[0], numbers[1]);
  return next === plain ? null : next;
}

/**
 * Decides whether a stats channel is the global one. A bare
 * "0-online-0-queue" keeps no scope in its name, so the parent decides.
 */
export function isGlobalStats(channel, name = channel?.name) {
  // The prefix keeps its full-width bar, so test it on the raw name. NFKC is
  // only for the styled letters in the label and category name.
  const raw = stripIconPrefix(name);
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
 * channel such as "5-online-2-queue・general" is never renamed.
 */
export function claimsStatsChannel(channel, scope, known = null) {
  // After the first rename the name carries only counts, so a stored row is
  // the only proof that the channel is ours. The stored scope wins, so the
  // global and the server loop never rename the same channel.
  if (known) return known.scope === scope;
  return claimsByName(channel, scope);
}

function claimsByName(channel, scope) {
  const name = stripIconPrefix(channel?.name);
  const base = statsChannelBase(name);
  const global = isGlobalStats(channel, name);
  if (scope === 'global' ? !global : global) return false;
  if (/player/i.test(plain(base)) && /queue/i.test(plain(base))) return true;
  if (PREFIX.test(name) && !base) {
    // A bare counter is only ours inside a status/server category. Without
    // that guard a player channel called "0-online-0-queue" in any category
    // would be renamed by the loop.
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
    let existing = null;
    try {
      existing = getStatsChannelName(channel.id)?.base ?? null;
    } catch {
      existing = null;
    }
    saveStatsChannelName({
      channelId: channel.id,
      guildId,
      scope,
      // Never overwrite a known label with a count-only or unrecognised name.
      base: statsChannelBase(channel.name) || existing || DEFAULT_STATS_BASE[scope] || DEFAULT_STATS_BASE.regional,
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

function recentRenames(channelId) {
  const now = Date.now();
  let stored = [];
  try {
    stored = getStatsRenameHistory(channelId);
  } catch {
    stored = [];
  }
  const memory = renameHistory.get(String(channelId)) ?? [];
  return [...new Set([...stored, ...memory])]
    .filter((time) => time > 0 && now - time < RENAME_WINDOW_MS)
    .sort((a, b) => a - b);
}

async function writeName(channel, text, { guildId, scope, minIntervalMs = 0 }) {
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

  // Honour the configured cadence, then Discord's rolling window of two
  // channel renames per ten minutes. The stored history survives restarts.
  const now = Date.now();
  const history = recentRenames(channel.id);
  const last = history.at(-1) ?? 0;
  if (last && now - last < Math.max(0, Number(minIntervalMs) || 0)) return;
  if (history.length >= RENAME_MAX_PER_WINDOW) return;

  try {
    await queueChannelRename(channel, text);
    log.info(`Stats channel ${scope} name -> ${text}`);
  } catch (error) {
    log.warn(`Stats channel rename failed for ${channel.id}: ${error.message}`);
  } finally {
    // Record the attempt on failure too, so a rate limit or a missing
    // permission does not retry on every tick.
    const attemptAt = Date.now();
    renameHistory.set(
      String(channel.id),
      [...history, attemptAt].sort((a, b) => a - b).slice(-RENAME_MAX_PER_WINDOW),
    );
    try {
      saveStatsRenameAt(channel.id, attemptAt);
    } catch {
      // The memory gate still protects this process.
    }
  }
}

/**
 * Live population in the global and server players/queue channel names.
 *
 * The counts come from RCON `serverinfo` snapshots in `server_live_stats`.
 * The loop runs at the configured interval and renames at most twice per
 * Discord's ten-minute window per channel, only when the counts differ. No
 * message or embed is posted.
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
          // Run `serverinfo` before reading the counts so the channel name
          // uses a fresh answer, not a cached poll.
          if (typeof rconManager.pollServerInfo === 'function') {
            await rconManager.pollServerInfo().catch(() => null);
          }
          syncLiveStats(rconManager);
        } catch (error) {
          log.warn('Live stats sync failed', error);
        }
      }

      const globalTotals = liveTotals({ staleMs });
      for (const guild of client.guilds.cache.values()) {
        let known = new Map();
        try {
          const activeIds = [...guild.channels.cache.keys()].map(String);
          const removed = pruneStaleStatsChannels(guild.id, activeIds);
          if (removed > 0) log.info(`Removed ${removed} stale stats channel row(s) for ${guild.id}.`);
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
            { guildId: guild.id, scope: 'regional', minIntervalMs: intervalMs },
          );
        }
        // Every matching global channel is updated, not only the first.
        for (const channel of globalChannels) {
          await writeName(
            channel,
            statsChannelName(globalTotals.players, globalTotals.queue),
            { guildId: guild.id, scope: 'global', minIntervalMs: intervalMs },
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
    `Live stats checked every ${Math.round(intervalMs / 1000)}s; names change up to ${RENAME_MAX_PER_WINDOW} times per ${RENAME_WINDOW_MS / 60_000} min per channel.`,
  );

  return () => clearInterval(timer);
}
