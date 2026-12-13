import { SlashCommandBuilder } from 'discord.js';
import { carryLinkToGuild, getGlobalLink, getLink, getLinkByGamertag } from '../db/repositories/links.js';
import { ValidationError } from '../core/errors.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { beginLinkChallenge, CHALLENGE_TTL_MS } from '../services/link-challenge-service.js';

/**
 * /link proves the gamertag with an in-game quick chat.
 *
 * The bot picks a random quick-chat phrase and asks the player to send it in
 * game. The WebRCON chat feed then reports the phrase and the gamertag that
 * sent it, so a player can only link a gamertag they control. The old
 * `playerlist` check only proved the name was online.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('link')
    .setDescription('Link your Xbox or PlayStation name with a quick chat check.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('platform')
        .setDescription('Console platform')
        .setRequired(true)
        .addChoices(
          { name: 'Xbox', value: 'xbox' },
          { name: 'PlayStation', value: 'playstation' },
        ),
    )
    .addStringOption((option) =>
      option.setName('gamertag').setDescription('Your exact in-game name, including spaces').setRequired(true).setMaxLength(32),
    ),
  access: 'player',
  defer: 'ephemeral',
  async execute(ctx) {
    const platform = ctx.option('platform');
    const gamertag = String(ctx.option('gamertag') ?? '').trim();

    if (!/^[\w .\-[\]]{2,32}$/.test(gamertag)) throw new ValidationError('That gamertag contains unsupported characters.');

    const current = getLink(ctx.guildId, ctx.userId);
    if (current && String(current.gamertag).toLowerCase() === gamertag.toLowerCase()) {
      // Linked on another server? Copy the verified account into this guild and
      // stop: one link covers every server the bot serves.
      const global = getGlobalLink(ctx.userId);
      if (global && String(global.guild_id) !== String(ctx.guildId)) {
        carryLinkToGuild({ guildId: ctx.guildId, userId: ctx.userId });
        await ctx.edit({
          embeds: [
            buildEmbed({
              title: 'Account carried over',
              color: COLORS.success,
              description: `You already linked **${current.gamertag}** on another server. The same account now works here, with no second check.`,
              fields: [
                { name: 'Platform', value: current.platform, inline: true },
                { name: 'Gamertag', value: current.gamertag, inline: true },
              ],
              footer: 'Use /unlink once to remove the account from every server',
            }),
          ],
        });
        return;
      }
      throw new ValidationError(`You are already linked to **${current.gamertag}**.`);
    }

    const owner = getLinkByGamertag(ctx.guildId, gamertag);
    if (owner && String(owner.user_id) !== String(ctx.userId)) {
      throw new ValidationError('That gamertag is already linked to another Discord account.');
    }

    const { phrase } = beginLinkChallenge({
      guildId: ctx.guildId,
      userId: ctx.userId,
      platform,
      gamertag,
      interaction: ctx.interaction,
    });

    const minutes = Math.round(CHALLENGE_TTL_MS / 60_000);
    await ctx.edit({
      embeds: [
        buildEmbed({
          title: 'One quick chat to finish',
          color: COLORS.info,
          description: [
            `Join the server as **${gamertag}**, open the **Quick Chat** wheel and send:`,
            `# ${phrase}`,
            'The bot watches the server chat. The link saves by itself the moment it sees the phrase.',
          ].join('\n'),
          fields: [
            { name: 'Platform', value: platform, inline: true },
            { name: 'Expires', value: `in ${minutes} minutes`, inline: true },
            { name: 'Wrong gamertag?', value: 'Run `/link` again with the right name.', inline: false },
          ],
          footer: 'Only the gamertag that sends the phrase is linked',
        }),
      ],
    });
  },
};
