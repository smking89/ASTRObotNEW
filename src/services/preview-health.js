import { createHash } from 'node:crypto';
import { COLORS } from '../config/constants.js';
import { PREVIEW_PANELS, INDEX_MARKER, rebuildPreviewIndex } from './preview-service.js';
import { sendStaffAlert } from './staff-alerts.js';
import { footerStarts } from '../ui/embed-markers.js';
import { getPreviewHealthAlert, savePreviewHealthAlert, savePreviewHealthRun } from '../db/repositories/preview-health.js';
import { createLogger } from '../core/logger.js';
import { normalizeStructureName } from './template-builder.js';

const log = createLogger('preview-health');
const DAY_MS = 24 * 3_600_000;

function footerOf(message) {
  return String(message?.embeds?.[0]?.footer?.text ?? '');
}

function hasImage(message) {
  return Boolean(message?.embeds?.[0]?.image?.url) || Number(message?.attachments?.size ?? 0) > 0;
}

/** One alert per day for the same issue set. A new issue set alerts at once. */
export function alertIsQuiet(previous, issueHash, now = Date.now()) {
  return Boolean(previous && previous.issue_hash === issueHash && now - Number(previous.last_sent_at) < DAY_MS);
}

const isIndexIssue = (issue) =>
  issue.includes('preview index') || issue.endsWith('not linked in the index.') || issue.endsWith('not pinned.');

/**
 * Problems in the preview channel, as plain strings.
 *
 * A post must exist, hold a real screenshot and be linked from the pinned
 * index. Pure so the smoke test can check it without Discord.
 */
export function previewHealthIssues(messages, { guildId, channelId }) {
  const issues = [];
  const index = messages.find((message) => footerStarts(footerOf(message), INDEX_MARKER));
  const links = String(index?.embeds?.[0]?.description ?? '');

  if (!index) {
    issues.push('The pinned preview index is missing.');
  } else if (index.pinned === false) {
    issues.push('The preview index is not pinned.');
  }

  for (const entry of PREVIEW_PANELS) {
    const post = messages.find((message) => footerStarts(footerOf(message), `AstroBot preview · ${entry.type}`));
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

/**
 * Checks every guild's preview channel.
 *
 * Index problems are repaired on the spot: rebuilding the index only writes
 * links to existing posts. A lost post or a missing image still needs staff.
 * Staff get at most one alert per day for the same issue set.
 */
export async function checkPreviewHealth({ client, notify = true } = {}) {
  if (!client?.guilds?.cache) return [];
  const report = [];

  for (const guild of client.guilds.cache.values()) {
    try {
      const channel = [...guild.channels.cache.values()].find(
        (item) => item?.isTextBased?.() && /bot.?previews/i.test(normalizeStructureName(item.name)),
      );
      if (!channel) continue;

      const collected = await channel.messages.fetch({ limit: 50 }).catch(() => null);
      let messages = collected ? [...collected.values()] : [];
      let issues = previewHealthIssues(messages, { guildId: guild.id, channelId: channel.id });
      let autoFixed = 0;

      // Rebuilding the index is safe and always leaves a valid list of links.
      const hasPost = messages.some((message) => footerStarts(footerOf(message), 'AstroBot preview · '));
      if (hasPost && issues.some(isIndexIssue)) {
        try {
          await rebuildPreviewIndex(channel, guild.id);
          issues = issues.filter((issue) => !isIndexIssue(issue));
          autoFixed = 1;
          log.info(`Preview index rebuilt in ${guild.name ?? guild.id}.`);
        } catch (error) {
          log.warn(`Preview index rebuild failed in ${guild.id}: ${error.message}`);
        }
      }

      savePreviewHealthRun({ guildId: guild.id, issues, autoFixed });

      let alerted = false;
      if (notify && issues.length > 0) {
        const hash = createHash('sha1').update(issues.join('\n')).digest('hex');
        const previous = getPreviewHealthAlert(guild.id);
        if (!alertIsQuiet(previous, hash)) {
          alerted = await sendStaffAlert(client, {
            kind: 'previewCheck',
            description: issues.slice(0, 10).map((issue) => `• ${issue}`).join('\n'),
            color: COLORS.warning,
            fields: [{ name: 'Channel', value: `<#${channel.id}>`, inline: true }],
          });
          if (alerted) savePreviewHealthAlert(guild.id, hash);
        }
      }

      if (issues.length === 0) {
        log.info(`Preview health OK in ${guild.name ?? guild.id}.${autoFixed ? ' Index rebuilt.' : ''}`);
      } else {
        log.warn(`Preview health: ${issues.length} issue(s) in ${guild.name ?? guild.id}.`);
      }

      report.push({
        guildId: guild.id,
        guildName: guild.name ?? guild.id,
        channelId: channel.id,
        issues,
        autoFixed,
        alerted,
      });
    } catch (error) {
      log.warn(`Preview health check failed for ${guild.id}: ${error.message}`);
    }
  }
  return report;
}
