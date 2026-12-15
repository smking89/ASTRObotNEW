import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { deleteQrBroadcast, qrBroadcastSummary } from '../../services/qr-broadcast-service.js';

/** /qrbroadcast delete: remove a saved preset and stop its timer. */
export default {
  name: 'delete',
  description: 'Remove a saved QR broadcast and stop its timer.',
  configure(sub) {
    sub.addIntegerOption((option) =>
      option.setName('id').setDescription('QR broadcast id.').setRequired(true).setMinValue(1),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const broadcast = deleteQrBroadcast({ guildId: ctx.guildId, id: Number(ctx.option('id')) });
    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `QR broadcast **#${broadcast.id}** removed.\n${qrBroadcastSummary(broadcast)}`,
          color: COLORS.neutral,
          footer: 'AstroBot · QR broadcasts',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
