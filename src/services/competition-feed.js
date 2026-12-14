import { ChannelType } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { listHistoryEntries } from '../db/repositories/history.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { relativeTimestamp } from '../utils/format.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('competitions');

/** Footer marker; one card per channel, edited in place. */
export const COMPETITION_MARKER = 'AstroBot board · competitions';

const CHANNEL_NAME = /^competitions?$/i;

/**
 * The configured channel wins. With no setting, a text channel named
 * #competition or #competitions is used.
 */
function competitionChannel(guildId, guild) {
  const configured = getGuildSettings(guildId).clan?.competitionChannelId;
  if (configured) return guild?.channels?.cache?.get(configured) ?? null;
  return (
    [...(guild?.channels?.cache?.values() ?? [])].find(
      (channel) => channel.type === ChannelType.GuildText && CHANNEL_NAME.test(channel.name),
    ) ?? null
  );
}

/**
 * Posts or refreshes the competitions card from the event results the bot
 * already records. The card is a real feed, not an empty leaderboard: it lists
 * the last five event winners with the time of each win.
 */
export async function refreshCompetitionBoards(client, { limit = 5 } = {}) {
  let refreshed = 0;
  for (const guild of client?.guilds?.cache?.values?.() ?? []) {
    const channel = competitionChannel(guild.id, guild);
    if (!channel?.isTextBased?.()) continue;

    try {
      const entries = listHistoryEntries({ guildId: guild.id, categories: ['event'], limit });
      const lines = entries.map(
        (entry) => `• **${entry.title}** — ${entry.summary} (${relativeTimestamp(entry.occurredAt, 'R')})`,
      );

      const payload = {
        embeds: [
          buildEmbed({
            title: '🏆 Competition results',
            color: COLORS.brand,
            description: lines.join('\n') || 'No competition results yet. Event winners appear here.',
            footer: COMPETITION_MARKER,
          }),
        ],
        allowedMentions: { parse: [] },
      };

      const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
      const existing = [...(recent?.values?.() ?? [])].find((message) =>
        String(message.embeds?.[0]?.footer?.text ?? '').includes(COMPETITION_MARKER),
      );
      if (existing) await existing.edit(payload);
      else await channel.send(payload);
      refreshed += 1;
    } catch (error) {
      log.warn(`competition card failed for ${guild.id}: ${error.message}`);
    }
  }
  return refreshed;
}
