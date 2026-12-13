import { COLORS } from '../config/constants.js';
import { PREVIEW_PANELS, INDEX_MARKER } from './preview-service.js';
import { sendStaffAlert } from './staff-alerts.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('preview-health');

function footerOf(message) {
  return String(message?.embeds?.[0]?.footer?.text ?? '');
}

function hasImage(message) {
  return Boolean(message?.embeds?.[0]?.image?.url) || Number(message?.attachments?.size ?? 0) > 0;
}

/**
 * Problems in the preview channel, as plain strings.
 *
 * A post must exist, hold a real screenshot and be linked from the pinned
 * index. Pure so the smoke test can check it without Discord.
 */
export function previewHealthIssues(messages, { guildId, channelId }) {
  const issues = [];
  const index = messages.find((message) => footerOf(message).startsWith(INDEX_MARKER));
  const links = String(index?.embeds?.[0]?.description ?? '');

  if (!index) {
    issues.push('The pinned preview index is missing.');
  } else if (index.pinned === false) {
    issues.push('The preview index is not pinned.');
  }

  for (const entry of PREVIEW_PANELS) {
    const post = messages.find((message) => footerOf(message).startsWith(`AstroBot preview · ${entry.type}`));
    if (!post) {
      issues.push(`${entry.label}: no preview post.`);
      continue;
    }
    if (!hasImage(post)) {
      issues.push(`${entry.label}: no image.`);
    }
    if (index && !links.includes(`/channels/${guildId}/${channelId}/${post.id}`)) {
      issues.push(`${entry.label}: not linked in the index.`);
    }
  }
  return issues;
}

/** Checks every guild's preview channel and tells staff about problems. */
export async function checkPreviewHealth({ client }) {
  if (!client?.guilds?.cache) return 0;
  let alerts = 0;

  for (const guild of client.guilds.cache.values()) {
    try {
      const channel = [...guild.channels.cache.values()].find(
        (item) => item?.isTextBased?.() && /bot.?previews/i.test(String(item.name ?? '')),
      );
      if (!channel) continue;

      const collected = await channel.messages.fetch({ limit: 50 }).catch(() => null);
      const messages = collected ? [...collected.values()] : [];
      const issues = previewHealthIssues(messages, { guildId: guild.id, channelId: channel.id });
      if (issues.length === 0) {
        log.info(`Preview health OK in ${guild.name ?? guild.id}.`);
        continue;
      }

      log.warn(`Preview health: ${issues.length} issue(s) in ${guild.name ?? guild.id}.`);
      const sent = await sendStaffAlert(client, {
        title: 'Preview check found problems',
        description: issues.slice(0, 10).map((issue) => `• ${issue}`).join('\n'),
        color: COLORS.warning,
        fields: [{ name: 'Channel', value: `<#${channel.id}>`, inline: true }],
      });
      if (sent) alerts += 1;
    } catch (error) {
      log.warn(`Preview health check failed for ${guild.id}: ${error.message}`);
    }
  }
  return alerts;
}
