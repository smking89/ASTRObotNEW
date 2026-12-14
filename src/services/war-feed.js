import { getGuildSettings } from '../db/repositories/guilds.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('war-feed');

/** Channel name used when the guild has not picked a war channel. */
const WAR_CHANNEL_NAME = /^(team[-_. ]?)?wars?$/i;

/**
 * The configured war channel wins. When staff set one, a missing channel means
 * no post: posting in a guessed channel would hide the broken setting.
 * With no setting, a channel named #wars or #team-wars is used.
 */
function warChannel(guildId, guild) {
  const configured = getGuildSettings(guildId).clan?.warChannelId;
  if (configured) {
    const channel = guild?.channels?.cache?.get(configured);
    if (!channel) log.warn(`war channel ${configured} is not in this server; war news is not posted`);
    return channel ?? null;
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
  } catch (error) {
    log.warn(`war news not posted in channel ${channel.id ?? '?'}: ${error.message}`);
    return null;
  }
}
