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

/**
 * Sends one bot notice to staff.
 *
 * Only the official guild (or the first guild) gets it, so customer servers do
 * not see another server's restart notes. The developer log channel is the
 * fallback when no staff channel is found.
 */
export async function sendStaffAlert(client, { title, description, color = COLORS.warning, fields = [] }) {
  if (!client?.isReady?.()) return false;
  const guild = client.guilds.cache.get(env.discord.officialGuildId) ?? client.guilds.cache.first() ?? null;

  let channel = guild ? pickStaffChannel(guild) : null;
  if (!channel && env.discord.developerLogChannelId) {
    channel = await client.channels.fetch(env.discord.developerLogChannelId).catch(() => null);
  }
  if (!channel?.isTextBased?.()) return false;

  try {
    await channel.send({
      embeds: [buildEmbed({ title, description, color, fields, footer: 'AstroBot staff alert' })],
      allowedMentions: { parse: [] },
    });
    return true;
  } catch (error) {
    log.warn(`Staff alert failed: ${error.message}`);
    return false;
  }
}
