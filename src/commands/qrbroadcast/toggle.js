import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { toggleQrBroadcast, qrBroadcastSummary } from '../../services/qr-broadcast-service.js';

/** /qrbroadcast toggle: pause or resume a saved preset. */
export default {
  name: 'toggle',
  description: 'Pause or resume a saved QR broadcast timer.',
  configure(sub) {
    sub.addIntegerOption((option) =>
      option.setName('id').setDescription('QR broadcast id.').setRequired(true).setMinValue(1),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const broadcast = toggleQrBroadcast({ guildId: ctx.guildId, id: Number(ctx.option('id')) });
    const state = broadcast.enabled
      ? `Resumed. Next send: <t:${Math.floor(Number(broadcast.next_run_at) / 1000)}:R>.`
      : 'Paused. The timer will not send it.';
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `QR broadcast #${broadcast.id} ${broadcast.enabled ? 'enabled' : 'paused'}`,
          description: `${qrBroadcastSummary(broadcast)}\n${state}`,
          color: broadcast.enabled ? COLORS.success : COLORS.neutral,
          footer: 'AstroBot · QR broadcasts',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
