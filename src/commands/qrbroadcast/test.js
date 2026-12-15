import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { runtime } from '../../core/runtime.js';
import { testQrBroadcast, qrBroadcastSummary } from '../../services/qr-broadcast-service.js';
import { truncate } from '../../utils/format.js';

/** /qrbroadcast test: send one preset immediately to check the game look. */
export default {
  name: 'test',
  description: 'Send one saved QR broadcast now to verify the in-game look.',
  configure(sub) {
    sub.addIntegerOption((option) =>
      option.setName('id').setDescription('QR broadcast id from /qrbroadcast create.').setRequired(true).setMinValue(1),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const result = await testQrBroadcast({
      guildId: ctx.guildId,
      connection,
      id: Number(ctx.option('id')),
    });
    const preview = result.layout.preview.join('\n').replaceAll('`', "'");

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `QR broadcast #${result.broadcast.id} test sent`,
          description: truncate(
            [
              qrBroadcastSummary(result.broadcast),
              `\`\`\`\n${preview}\n\`\`\``,
              `Console: \`${String(result.reply ?? '').slice(0, 160) || 'no reply'}\``,
            ].join('\n'),
            3900,
          ),
          color: COLORS.success,
          footer: 'AstroBot · QR broadcasts',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
