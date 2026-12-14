import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { runtime } from '../core/runtime.js';
import { startManualAutoEvent } from '../services/auto-event-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { formatCoins, relativeTimestamp } from '../utils/format.js';

/** Staff can start the same kill race on demand, without the weekly slot. */
export default {
  data: new SlashCommandBuilder()
    .setName('kill-race')
    .setDescription('Start a kill race now. Staff only, Pro or Max server.')
    .setDMPermission(false)
    .addIntegerOption((option) =>
      option.setName('prize').setDescription('Coins for the top killer').setMinValue(0).setMaxValue(1_000_000),
    )
    .addIntegerOption((option) =>
      option.setName('minutes').setDescription('How long kills count, 5 to 720 minutes').setMinValue(5).setMaxValue(720),
    )
    .addChannelOption((option) =>
      option
        .setName('channel')
        .setDescription('Where to post the join card')
        .addChannelTypes(ChannelType.GuildText),
    ),
  access: 'staff',
  async execute(ctx) {
    // Posting the join card can pass Discord's 3 second window.
    await ctx.defer({ ephemeral: true });

    const event = await startManualAutoEvent({
      guildId: ctx.guildId,
      channelId: ctx.option('channel') ?? null,
      prize: Number(ctx.option('prize')) || 0,
      minutes: Number(ctx.option('minutes')) || 60,
      client: runtime.client,
    });

    return ctx.reply({
      embeds: [
        buildEmbed({
          title: '⚔️ Kill race started',
          color: COLORS.success,
          description: [
            `Joins close ${relativeTimestamp(event.join_until, 'R')}. Kills count until ${relativeTimestamp(event.ends_at, 'R')}.`,
            `Prize: **${formatCoins(event.prize)}** and one competition win.`,
            `Join card posted in <#${event.channel_id}>.`,
          ].join('\n'),
          footer: 'AstroBot · manual event',
        }),
      ],
    });
  },
};
