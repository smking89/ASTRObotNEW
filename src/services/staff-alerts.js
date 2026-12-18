import { MessageFlags } from 'discord.js';
import { env } from '../config/env.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { createLogger } from '../core/logger.js';
import { normalizeStructureName } from './template-builder.js';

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
      (channel) =>
        channel?.isTextBased?.() && /staff[- ]?(hub|review|chat|operations|log)/i.test(normalizeStructureName(channel.name)),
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
      (channel) => channel?.isTextBased?.() && BOT_LOG_NAME.test(normalizeStructureName(channel.name)),
    ) ?? null
  );
}

/**
 * Every bot notice, with its own push rule. A routine note is silent: it sits
 * in the log when someone looks, and it does not buzz a phone. A real problem
 * stays loud. The title is a fallback for a caller that gives none.
 */
export const ALERT_KINDS = {
  restart: { title: 'AstroBot restarted', silent: true },
  shutdown: { title: 'AstroBot shutting down', silent: true },
  deployWait: { title: 'Command deploy is waiting on Discord', silent: true },
  deployFailed: { title: 'Command deploy failed', silent: false },
  previewCheck: { title: 'Preview check found problems', silent: true },
  iconFreshness: { title: 'Icon freshness check found problems', silent: true },
  streakStuck: { title: 'Login streak reward stuck', silent: false },
  templateCopyOpen: { title: 'Template copy stayed open', silent: false },
};

/** The rules for one kind. A note without a kind stays loud. */
export function alertKind(kind) {
  return ALERT_KINDS[kind] ?? { title: '', silent: false };
}

/** The live count on one line: one number, or the smallest and largest. */
export function liveCountText(live = 0) {
  const counts = (Array.isArray(live) ? live : [live]).map((value) => Math.max(0, Number(value) || 0));
  if (counts.length === 0) return '0';
  const low = Math.min(...counts);
  const high = Math.max(...counts);
  return low === high ? String(low) : `${low}–${high}`;
}

/** A short restart line. It never lists other Discord servers by name. */
export function restartNoticeText({ changed = 0, unchanged = 0, live = 0 } = {}) {
  const servers = changed + unchanged;
  const scope = servers === 1 ? '1 Discord server' : `${servers} Discord servers`;
  const count = liveCountText(live);
  if (changed === 0) return `Commands unchanged, ${count} live on ${scope}.`;
  return `Commands updated on ${changed} of ${scope}, ${count} live.`;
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
 * The kind fills in the title and the push rule, so call sites stay short and
 * the table above is the one place that says which notes are quiet.
 */
export async function sendStaffAlert(
  client,
  { kind = null, title, description, color = COLORS.warning, fields = [], silent } = {},
) {
  if (!client?.isReady?.()) return false;
  const rule = alertKind(kind);
  const shownTitle = title ?? rule.title;
  const quiet = silent ?? rule.silent;
  const guild = alertGuild(client);

  let channel = guild ? pickBotLogChannel(guild) : null;
  if (!channel && env.discord.developerLogChannelId) {
    channel = await client.channels.fetch(env.discord.developerLogChannelId).catch(() => null);
  }
  if (!channel && guild) channel = pickStaffChannel(guild);
  if (!channel?.isTextBased?.()) return false;

  try {
    await channel.send({
      embeds: [buildEmbed({ title: shownTitle, description, color, fields })],
      allowedMentions: { parse: [] },
      ...(quiet ? { flags: MessageFlags.SuppressNotifications } : {}),
    });
    log.info(`Staff alert "${shownTitle}" sent to #${channel.name ?? channel.id}.`);
    return true;
  } catch (error) {
    log.warn(`Staff alert failed: ${error.message}`);
    return false;
  }
}
