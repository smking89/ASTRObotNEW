import { COLORS } from '../config/constants.js';
import { createLogger } from '../core/logger.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { buildEmbed } from '../ui/embeds.js';
import { truncate } from '../utils/format.js';

const log = createLogger('activity-feeds');

const normalizeName = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Keeps player text from turning into Discord headings, lists or formatting. */
function escapeDiscordMarkdown(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/([*_~`|[\]])/g, '\\$1')
    .replace(/^(\s*)(#{1,6}|[-+]|>)(\s)/gm, '$1\\$2$3');
}

function listChannels(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (typeof collection.values === 'function') {
    try {
      return [...collection.values()];
    } catch {
      return [];
    }
  }
  return [];
}

function canSend(channel) {
  return Boolean(channel && (typeof channel.send === 'function' || channel.isTextBased?.()));
}

async function fetchConfiguredChannel(client, guild, channelId) {
  if (!channelId) return null;
  const id = String(channelId);
  const cached = guild?.channels?.cache?.get?.(id);
  if (canSend(cached)) return cached;
  const fetched = await guild?.channels?.fetch?.(id).catch(() => null);
  if (canSend(fetched)) return fetched;
  const direct = await client?.channels?.fetch?.(id).catch(() => null);
  return canSend(direct) ? direct : null;
}

/** Finds a configured feed channel, then a guild channel by name such as `admin-feed`. */
export async function resolveFeedChannel({ client, guildId, configuredIds = [], names = [] } = {}) {
  if (!client || !guildId) return null;

  let guild = client.guilds?.cache?.get?.(guildId) ?? null;
  if (!guild) guild = await client.guilds?.fetch?.(guildId).catch(() => null);

  for (const channelId of configuredIds) {
    const channel = await fetchConfiguredChannel(client, guild, channelId);
    if (channel) return channel;
  }

  const wanted = new Set(names.map(normalizeName).filter(Boolean));
  if (wanted.size === 0) return null;
  const findByName = (collection) =>
    listChannels(collection).find((channel) => wanted.has(normalizeName(channel?.name)) && canSend(channel)) ?? null;

  let channel = findByName(guild?.channels?.cache);
  if (!channel && guild?.channels?.fetch) {
    const all = await guild.channels.fetch().catch(() => null);
    channel = findByName(all);
  }
  return channel ?? null;
}

function guildSettings(guildId) {
  try {
    return getGuildSettings(guildId) ?? {};
  } catch {
    return {};
  }
}

async function sendEmbed(channel, embed) {
  if (!channel?.send) return false;
  try {
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
    return true;
  } catch (error) {
    log.warn(`Feed post failed: ${error.message}`);
    return false;
  }
}

function cleanPosition(position) {
  if (!position) return null;
  const values = [position.x, position.y, position.z].map((value) => Number(value));
  if (!values.every(Number.isFinite)) return null;
  return `(${values.map((value) => Math.round(value)).join(', ')})`;
}

/** Posts one admin or moderator spawn to the admin feed. */
export async function postAdminSpawn({
  client,
  guildId,
  actorId = null,
  actorName = null,
  entityName = 'Entity',
  spawned = 0,
  amount = null,
  position = null,
  serverLabel = null,
  targetName = null,
  source = 'Spawn command',
  repeatName = null,
  repeatMinutes = null,
} = {}) {
  const count = Number(spawned) || 0;
  if (!client || !guildId || count <= 0) return false;
  const settings = guildSettings(guildId);
  const channel = await resolveFeedChannel({
    client,
    guildId,
    configuredIds: [settings.channels?.adminFeed],
    names: ['admin-feed'],
  });
  if (!channel) return false;

  const actor = actorId ? (actorName ? `${actorName} (<@${actorId}>)` : `<@${actorId}>`) : actorName || 'Staff';
  const requested = Number(amount) || 0;
  const countText = requested > count ? `${count} of ${requested}` : String(count);
  const where = cleanPosition(position);
  const fields = [
    { name: 'Staff', value: truncate(actor, 1024), inline: true },
    { name: 'Spawned', value: truncate(`${countText} × ${entityName}`, 1024), inline: true },
    { name: 'Source', value: truncate(source, 1024), inline: true },
  ];
  if (targetName) fields.push({ name: 'At player', value: truncate(targetName, 1024), inline: true });
  if (where) fields.push({ name: 'Position', value: where, inline: true });
  if (serverLabel) fields.push({ name: 'Server', value: truncate(serverLabel, 1024), inline: true });
  if (repeatName) {
    fields.push({
      name: 'Repeating spawn',
      value: truncate(`${repeatName}${repeatMinutes ? ` · every ${repeatMinutes} min` : ''}`, 1024),
      inline: false,
    });
  }

  const embed = buildEmbed({
    title: 'Admin spawn',
    color: COLORS.warning,
    description: `${actor} spawned **${countText} × ${entityName}**${targetName ? ` at **${targetName}**` : ''}.`,
    fields,
    footer: 'Admin feed',
  });
  return sendEmbed(channel, embed);
}

/** Posts a raw console admin line to the admin feed. */
export async function postAdminAction({ client, guildId, raw, serverLabel = null } = {}) {
  if (!client || !guildId || !String(raw ?? '').trim()) return false;
  const settings = guildSettings(guildId);
  const channel = await resolveFeedChannel({
    client,
    guildId,
    configuredIds: [settings.channels?.adminFeed, settings.channels?.modLog],
    names: ['admin-feed'],
  });
  if (!channel) return false;
  const embed = buildEmbed({
    title: 'Admin action',
    color: COLORS.warning,
    description: truncate(String(raw).replaceAll('`', "'"), 3500),
    fields: serverLabel ? [{ name: 'Server', value: truncate(serverLabel, 1024), inline: true }] : [],
    footer: 'Admin feed',
  });
  return sendEmbed(channel, embed);
}

/** Posts one note a player wrote in game to the note feed. */
export async function postPlayerNote({ client, guildId, playerName = null, message = '', serverLabel = null } = {}) {
  const text = String(message ?? '').trim();
  if (!client || !guildId || !text) return false;
  const settings = guildSettings(guildId);
  const channel = await resolveFeedChannel({
    client,
    guildId,
    configuredIds: [settings.channels?.noteFeed],
    names: ['note-feed'],
  });
  if (!channel) return false;
  const player = escapeDiscordMarkdown(String(playerName ?? '').replace(/\s+/g, ' ').trim() || 'A player');
  const body = escapeDiscordMarkdown(text);
  const embed = buildEmbed({
    title: 'Player note',
    color: COLORS.info,
    description: truncate(`**${player}** wrote in a note:\n\n${body}`, 3900),
    fields: serverLabel ? [{ name: 'Server', value: truncate(serverLabel, 1024), inline: true }] : [],
    footer: 'Note feed',
  });
  return sendEmbed(channel, embed);
}
