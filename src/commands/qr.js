import { SlashCommandBuilder } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { QR_PROMO_GOLD, buildQrLines, sendQrBroadcast } from '../services/qr-code.js';
import { buildQrPreviewPayload } from '../services/qr-preview-image.js';

/**
 * /qr turns a link into a rich-text block QR code and sends it to the game
 * with one quoted `serverbroadcastmessage` command.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('qr')
    .setDescription('Turn a link into a QR code and send it as a server broadcast.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('url').setDescription('The link to encode.').setRequired(true).setMaxLength(300),
    )
    .addStringOption((option) =>
      option
        .setName('promo')
        .setDescription('Words beside the QR. Use | between up to 4 lines.')
        .setRequired(false)
        .setMaxLength(120),
    )
    .addIntegerOption((option) =>
      option
        .setName('version')
        .setDescription('QR size. Leave empty to pick the smallest code that fits (21×21 or 25×25).')
        .setRequired(false)
        .addChoices({ name: '21×21 (version 1)', value: 1 }, { name: '25×25 (version 2)', value: 2 }),
    )
    .addBooleanOption((option) =>
      option.setName('send').setDescription('Send it now. Default yes.').setRequired(false),
    ),
  access: 'restricted',
  cooldownMs: 10_000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const url = String(ctx.option('url') ?? '').trim();
    const promo = String(ctx.option('promo') ?? '').trim();
    const version = ctx.option('version') ? Number(ctx.option('version')) : null;
    const send = ctx.option('send') !== false;

    const qr = buildQrLines({ url, promo, version });

    let note = 'Nothing was sent. Run the command again with `send:true` to send it.';
    if (send) {
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

      const reply = await sendQrBroadcast({ connection, lines: qr.lines });
      note = reply ? `Sent to server broadcast. Console: \`${reply.slice(0, 120)}\`` : 'Sent to server broadcast.';
    }

    const layout = {
      hud_mode: 'top-right',
      version: qr.version,
      position: 'left',
      top: [],
      side: qr.promos,
      bottom: [],
      color: QR_PROMO_GOLD,
      size: 80,
      bold: false,
      framed: qr.framed,
    };
    await ctx.reply(
      buildQrPreviewPayload({
        url,
        layout,
        title: `QR code: ${qr.modules}×${qr.modules} (version ${qr.version})`,
        description: [
          qr.promos.length > 0 ? `Promo lines:\n${qr.promos.map((line) => `• ${line}`).join('\n')}` : null,
          `${qr.rows} text rows · ${qr.width} modules wide · error correction L · ${url}`,
          note,
          'The command uses `serverbroadcastmessage` with compact block rows inside `<line-height=55%><size=16><mspace=0.5em>`.',
          'A custom zone message holds only 100 characters, so the code goes to server broadcast.',
        ]
          .filter(Boolean)
          .join('\n'),
        color: COLORS.brand,
        footer: null,
      }),
    );
  },
};
