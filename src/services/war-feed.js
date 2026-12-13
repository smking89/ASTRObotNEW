import { getGuildSettings } from '../db/repositories/guilds.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';

/** Channel name used when the guild has not picked a war channel. */
const WAR_CHANNEL_NAME = /^(team[-_. ]?)?wars?$/i;

/** The configured war channel, else a channel named #wars or #team-wars. */
function warChannel(guildId, guild) {
  const settings = getGuildSettings(guildId);
  const configured = settings.clan?.warChannelId;
  if (configured) {
    const channel = guild?.channels?.cache?.get(configured);
    if (channel) return channel;
  }
  return [...(guild?.channels?.cache?.values() ?? [])].find((channel) => WAR_CHANNEL_NAME.test(channel.name)) ?? null;
}

/**
 * Posts war news to the war channel. A missing channel, a missing permission
 * or a send error never stops the war itself.
 */
export async function postWarFeed({ guildId, guild, team, opponent, ended = false }) {
  const channel = warChannel(guildId, guild);
  if (!channel?.isTextBased?.()) return null;

  const other = opponent ? `**${opponent.name}** [${opponent.tag}]` : 'the other team';
  const description = ended
    ? `**${team.name}** [${team.tag}] ended the war with ${other}.`
    : `**${team.name}** [${team.tag}] declared war on ${other}.`;

  try {
    return await channel.send({
      embeds: [
        buildEmbed({
          title: ended ? '🏳️ War ended' : '⚔️ War declared',
          description,
          color: ended ? COLORS.neutral : COLORS.warning,
          footer: 'AstroBot · team wars',
        }),
      ],
      allowedMentions: { parse: [] },
    });
  } catch {
    return null;
  }
}
