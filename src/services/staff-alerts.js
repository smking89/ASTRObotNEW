import { MessageFlags } from 'discord.js';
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

/** A short restart line. It never lists other Discord servers by name. */
export function restartNoticeText({ changed = 0, unchanged = 0, live = 0 } = {}) {
  const servers = changed + unchanged;
  const scope = servers === 1 ? '1 Discord server' : `${servers} Discord servers`;
  if (changed === 0) return `Commands unchanged, ${live} live on ${scope}.`;
  return `Commands updated on ${changed} of ${scope}, ${live} live.`;
}

/**
 * The guild that gets bot notices: the official guild, else the first one.
 * Both the sender and the switch read it here, so they never disagree.
 */
export function alertGuild(client) {
  return client?.guilds?.cache?.get?.(env.discord.officialGuildId) ?? client?.guilds?.cache?.first?.() ?? null;
}

/** The staff switch for restart and shutdown notices. On unless turned off. */
export function restartNoticeOn(client) {
  const guild = alertGuild(client);
  if (!guild) return true;
  try {
    return getGuildSettings(guild.id)?.notifications?.restartNotice !== false;
  } catch {
    return true;
  }
}

/**
 * Sends one bot notice to the bot log channel, so staff chat stays clean.
 *
 * Only the official guild (or the first guild) gets it, so customer servers do
 * not see another server's restart notes. The developer log channel comes next,
 * and a staff channel is the last fallback so a note is never lost.
 *
 * `silent` stops the phone push for routine notes such as a planned restart.
 */
export async function sendStaffAlert(client, { title, description, color = COLORS.warning, fields = [], silent = false }) {
  if (!client?.isReady?.()) return false;
  const guild = alertGuild(client);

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
      ...(silent ? { flags: MessageFlags.SuppressNotifications } : {}),
    });
    log.info(`Staff alert "${title}" sent to #${channel.name ?? channel.id}.`);
    return true;
  } catch (error) {
    log.warn(`Staff alert failed: ${error.message}`);
    return false;
  }
}
