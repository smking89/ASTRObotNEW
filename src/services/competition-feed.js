import { ChannelType } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getDb } from '../db/index.js';
import { buildEmbed } from '../ui/embeds.js';
import { footerHas } from '../ui/embed-markers.js';
import { COLORS } from '../config/constants.js';
import { formatNumber } from '../utils/format.js';
import { createLogger } from '../core/logger.js';
import { normalizeStructureName } from './template-builder.js';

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
      (channel) => channel.type === ChannelType.GuildText && CHANNEL_NAME.test(normalizeStructureName(channel.name)),
    ) ?? null
  );
}

/** Top players by competition wins, the stat competitions already record. */
function competitionLeaders(guildId, limit) {
  return getDb()
    .prepare(
      `SELECT user_id, competition_wins FROM players
        WHERE guild_id = ? AND competition_wins > 0
        ORDER BY competition_wins DESC LIMIT ?`,
    )
    .all(String(guildId), Math.max(1, Math.min(25, Number(limit) || 5)));
}

/**
 * Posts or refreshes the competitions card. It lists the players with the most
 * competition wins, so the channel always shows the current standing.
 */
export async function refreshCompetitionBoards(client, { limit = 5 } = {}) {
  let refreshed = 0;
  for (const guild of client?.guilds?.cache?.values?.() ?? []) {
    const channel = competitionChannel(guild.id, guild);
    if (!channel?.isTextBased?.()) continue;

    try {
      const leaders = competitionLeaders(guild.id, limit);
      const lines = leaders.map(
        (row, index) => `${index + 1}. <@${row.user_id}> — **${formatNumber(row.competition_wins)}** win(s)`,
      );

      const payload = {
        embeds: [
          buildEmbed({
            title: '🏆 Competition results',
            color: COLORS.brand,
            description: lines.join('\n') || 'No competition wins yet. The first winner appears here.',
            footer: COMPETITION_MARKER,
          }),
        ],
        allowedMentions: { parse: [] },
      };

      const recent = await channel.messages.fetch({ limit: 50 }).catch(() => null);
      const existing = [...(recent?.values?.() ?? [])].find((message) =>
        footerHas(message.embeds?.[0]?.footer?.text, COMPETITION_MARKER),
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
