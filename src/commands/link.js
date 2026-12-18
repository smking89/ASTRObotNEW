import { ButtonStyle, SlashCommandBuilder } from 'discord.js';
import {
  carryLinkToGuild,
  getGlobalLink,
  getLink,
  getLinkByExternalId,
  getLinkByGamertag,
} from '../db/repositories/links.js';
import { ValidationError } from '../core/errors.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { beginLinkChallenge, CHALLENGE_TTL_MS } from '../services/link-challenge-service.js';
import { beginSteamChallenge, fetchSteamProfile, STEAM_CHALLENGE_TTL_MS } from '../services/steam-link-service.js';
import { button, customId, row } from '../ui/components.js';

import { icon } from '../ui/icons.js';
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
    .setDescription('Link your Xbox, PlayStation or Steam account.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('platform')
        .setDescription('Account platform')
        .setRequired(true)
        .addChoices(
          { name: 'Xbox', value: 'xbox' },
          { name: 'PlayStation', value: 'playstation' },
          { name: 'Steam', value: 'steam' },
        ),
    )
    .addStringOption((option) =>
      option.setName('gamertag').setDescription('Console: exact in-game name. Steam: profile link or custom name').setRequired(false).setMaxLength(120),
    )
    .addStringOption((option) =>
      option.setName('steamid').setDescription('Steam: SteamID64 or profile link (Steam only)').setRequired(false).setMaxLength(120),
    ),
  access: 'player',
  defer: 'ephemeral',
  async execute(ctx) {
    const platform = ctx.option('platform');
    const gamertag = String(ctx.option('gamertag') ?? '').trim();

    if (platform === 'steam') {
      const input = String(ctx.option('steamid') ?? '').trim() || gamertag;
      if (!input) {
        throw new ValidationError('Give your SteamID64 or your Steam profile link in the **steamid** option.');
      }

      const profile = await fetchSteamProfile(input);
      const current = getLink(ctx.guildId, ctx.userId);
      if (current && current.platform === 'steam' && String(current.external_id) === String(profile.steamId)) {
        if (String(current.guild_id) !== String(ctx.guildId)) {
          carryLinkToGuild({ guildId: ctx.guildId, userId: ctx.userId });
          await ctx.edit({
            embeds: [
              buildEmbed({
                title: 'Steam account carried over',
                color: COLORS.success,
                description: `**${current.gamertag}** already works on this server. No second code is needed.`,
              }),
            ],
            components: [],
          });
          return;
        }
        throw new ValidationError(`You are already linked to **${current.gamertag}**.`);
      }

      const owner = getLinkByExternalId(profile.steamId);
      if (owner && String(owner.user_id) !== String(ctx.userId)) {
        throw new ValidationError('That Steam account is already linked to another Discord account.');
      }

      const { token, code } = beginSteamChallenge({
        guildId: ctx.guildId,
        userId: ctx.userId,
        steamId: profile.steamId,
        persona: profile.persona,
        profileUrl: profile.url,
      });
      const minutes = Math.round(STEAM_CHALLENGE_TTL_MS / 60_000);
      await ctx.edit({
        embeds: [
          buildEmbed({
            title: 'One code to finish the Steam link',
            color: COLORS.info,
            description: [
              `Open your Steam profile and put this code in **Edit Profile → Summary**:`,
              `\`${code}\``,
              'Save the profile, then press **Verify Steam**. Steam can take a minute to show the new text.',
            ].join('\n'),
            fields: [
              { name: 'Profile', value: `[${profile.persona}](${profile.url})`, inline: true },
              { name: 'SteamID64', value: `\`${profile.steamId}\``, inline: true },
              { name: 'Expires', value: `in ${minutes} minutes`, inline: true },
            ],
            footer: 'The code proves the profile belongs to you',
          }),
        ],
        components: [
          row(
            button({
              id: customId('link', 'steamverify', token),
              label: 'Verify Steam',
              emoji: icon('check'),
              style: ButtonStyle.Success,
            }),
          ),
        ],
      });
      return;
    }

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
