import { env } from '../config/env.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('staff-alerts');

/**
 * Staff channel for bot notices: review, mod log, broadcasts, then a named
 * staff channel. Settings are injectable so the smoke test can try each case.
 */
export function pickStaffChannel(guild, settingsOverride = undefined) {
  let settings = settingsOverride;
  if (settings === undefined) {
    try {
      settings = getGuildSettings(guild.id);
    } catch {
      // A guild without settings falls back to its channel names.
    }
  }
  const configured = settings?.staff?.reviewChannelId ?? settings?.channels?.modLog ?? settings?.channels?.broadcasts;
  if (configured) {
    const channel = guild.channels.cache.get(configured);
    if (channel?.isTextBased?.()) return channel;
  }
  return (
    [...guild.channels.cache.values()].find(
      (channel) => channel?.isTextBased?.() && /staff[- ]?(hub|review|chat|operations|log)/i.test(String(channel.name ?? '')),
    ) ?? null
  );
}

// A channel for bot notices, such as #bot-logs or #dev-logs.
const BOT_LOG_NAME = /(^|[\s_-])(bot|dev|developer|debug)[\s_-]*logs?($|[\s_-])/i;

/**
 * The bot log channel. Restart, shutdown and deploy notes belong there.
 * The saved setting wins; a channel named bot-logs is the default.
 */
export function pickBotLogChannel(guild, settingsOverride = undefined) {
  let settings = settingsOverride;
  if (settings === undefined) {
    try {
      settings = getGuildSettings(guild.id);
    } catch {
      // A guild without settings falls back to its channel names.
    }
  }
  const configured = settings?.channels?.botLogs;
  if (configured) {
    const chosen = guild?.channels?.cache?.get?.(configured);
    if (chosen?.isTextBased?.()) return chosen;
  }
  return (
    [...(guild?.channels?.cache?.values?.() ?? [])].find(
      (channel) => channel?.isTextBased?.() && BOT_LOG_NAME.test(String(channel.name ?? '')),
    ) ?? null
  );
}

/**
 * Sends one bot notice to the bot log channel, so staff chat stays clean.
 *
 * Only the official guild (or the first guild) gets it, so customer servers do
 * not see another server's restart notes. The developer log channel comes next,
 * and a staff channel is the last fallback so a note is never lost.
 */
export async function sendStaffAlert(client, { title, description, color = COLORS.warning, fields = [] }) {
  if (!client?.isReady?.()) return false;
  const guild = client.guilds.cache.get(env.discord.officialGuildId) ?? client.guilds.cache.first() ?? null;

  let channel = guild ? pickBotLogChannel(guild) : null;
  if (!channel && env.discord.developerLogChannelId) {
    channel = await client.channels.fetch(env.discord.developerLogChannelId).catch(() => null);
  }
  if (!channel && guild) channel = pickStaffChannel(guild);
  if (!channel?.isTextBased?.()) return false;

  try {
    await channel.send({
      embeds: [buildEmbed({ title, description, color, fields })],
      allowedMentions: { parse: [] },
    });
    log.info(`Staff alert "${title}" sent to #${channel.name ?? channel.id}.`);
    return true;
  } catch (error) {
    log.warn(`Staff alert failed: ${error.message}`);
    return false;
  }
}
