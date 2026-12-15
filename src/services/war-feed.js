import { getGuildSettings } from '../db/repositories/guilds.js';
import { endWar, getTeam, listExpiredWars, WAR_LENGTH_MS } from '../db/repositories/teams.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { createLogger } from '../core/logger.js';
import { normalizeStructureName } from './template-builder.js';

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
  return [...(guild?.channels?.cache?.values() ?? [])].find((channel) => WAR_CHANNEL_NAME.test(normalizeStructureName(channel.name))) ?? null;
}

/**
 * Posts war news to the war channel. A missing channel, a missing permission
 * or a send error never stops the war itself.
 */
export async function postWarFeed({ guildId, guild, team, opponent, ended = false, expired = false, score = null }) {
  const channel = warChannel(guildId, guild);
  if (!channel?.isTextBased?.()) return null;

  const other = opponent ? `**${opponent.name}** [${opponent.tag}]` : 'the other team';
  const description = expired
    ? `The war between **${team.name}** [${team.tag}] and ${other} reached ${WAR_LENGTH_MS / 86_400_000} days. Final score **${score ?? '0-0'}**.`
    : ended
      ? `**${team.name}** [${team.tag}] ended the war with ${other}.`
      : `**${team.name}** [${team.tag}] declared war on ${other}.`;
  const title = expired ? '🏳️ War ended after 7 days' : ended ? '🏳️ War ended' : '⚔️ War declared';

  try {
    return await channel.send({
      embeds: [
        buildEmbed({
          title,
          description,
          color: ended || expired ? COLORS.neutral : COLORS.warning,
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

/**
 * Closes every war past the seven day limit and posts the result. Runs on a
 * timer, so a war never stays active forever.
 */
export async function expireWars(client, { now = Date.now() } = {}) {
  let closed = 0;
  for (const war of listExpiredWars(now)) {
    const guild = client?.guilds?.cache?.get(String(war.guild_id)) ?? null;
    // A guild outside the cache is retried on the next sweep, so the result
    // card is never lost.
    if (!guild) continue;

    const team = getTeam(war.team_id);
    const opponent = getTeam(war.opponent_team_id);
    if (!team) {
      endWar(war.id, now);
      closed += 1;
      continue;
    }

    // Post first: a card that cannot be sent is retried before the war closes.
    await postWarFeed({ guildId: war.guild_id, guild, team, opponent, ended: true, expired: true, score: war.score });
    endWar(war.id, now);
    closed += 1;
  }
  if (closed > 0) log.info(`Closed ${closed} expired war(s).`);
  return closed;
}
