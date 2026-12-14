import { ChannelType } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { leaderboardBoard } from './leaderboard-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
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
 * Draws the competition leaders card once per guild and edits it in place.
 * Competition wins come from the player stats the bot already records.
 */
export async function refreshCompetitionBoards(client, { limit = 10 } = {}) {
  let refreshed = 0;
  for (const guild of client?.guilds?.cache?.values?.() ?? []) {
    const channel = competitionChannel(guild.id, guild);
    if (!channel?.isTextBased?.()) continue;

    try {
      const board = await leaderboardBoard({
        guild,
        guildId: guild.id,
        metric: 'competition_wins',
        limit,
        title: 'Competition leaders',
        eyebrow: 'ASTROBOT',
      });
      const payload = {
        embeds: [
          buildEmbed({
            title: '🏆 Competition leaders',
            color: COLORS.brand,
            description: 'Most competition wins on this server. The card refreshes once a day.',
            image: 'attachment://leaderboard.png',
            footer: COMPETITION_MARKER,
          }),
        ],
        files: [board.attachment],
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
      log.warn(`competition board failed for ${guild.id}: ${error.message}`);
    }
  }
  return refreshed;
}
