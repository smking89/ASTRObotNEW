import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { getPref, setPref } from '../db/repositories/prefs.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';

export default {
  data: new SlashCommandBuilder()
    .setName('notifications')
    .setDescription('Choose which direct messages the bot may send you.')
    .setDMPermission(false)
    .addBooleanOption((option) =>
      option.setName('auction_dms').setDescription('Direct messages for outbid, won and refunded auctions.').setRequired(false),
    ),
  access: 'player',
  async execute(ctx) {
    const choice = ctx.option('auction_dms');
    if (choice !== null && choice !== undefined) {
      setPref(ctx.guildId, ctx.userId, 'auctionDms', choice ? 'on' : 'off');
    }

    const enabled = getPref(ctx.guildId, ctx.userId, 'auctionDms', 'on') !== 'off';
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Notifications',
          description: `Auction direct messages: **${enabled ? 'on' : 'off'}**\nUse \`/notifications auction_dms:${enabled ? 'false' : 'true'}\` to change it.`,
          color: COLORS.info,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
