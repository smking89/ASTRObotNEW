import { button, customId, row } from '../../ui/components.js';
import { COLORS } from '../../config/constants.js';
import { runtime } from '../../core/runtime.js';
import { createQrBroadcast, qrBroadcastLayout, qrBroadcastSummary } from '../../services/qr-broadcast-service.js';
import { buildQrPreviewPayload } from '../../services/qr-preview-image.js';
import { truncate } from '../../utils/format.js';

import { icon } from '../../ui/icons.js';
/** /qrbroadcast create: save a repeating QR broadcast and show its preview. */
export default {
  name: 'create',
  description: 'Save a repeating QR broadcast and preview the game layout.',
  configure(sub) {
    sub.addStringOption((option) =>
      option
        .setName('name')
        .setDescription('Name for this preset, so you can pick it later by name.')
        .setRequired(true)
        .setMaxLength(60),
    );
    sub.addStringOption((option) =>
      option.setName('url').setDescription('The link to encode. Zone Banner mode puts it last in the banner text.').setRequired(true).setMaxLength(300),
    );
    sub.addStringOption((option) =>
      option
        .setName('qr_position')
        .setDescription('Where the QR sits in Top-Right mode. Default left.')
        .setRequired(false)
        .addChoices(
          { name: 'Left of side text', value: 'left' },
          { name: 'Right of side text', value: 'right' },
          { name: 'Top of side text', value: 'top' },
          { name: 'Bottom of side text', value: 'bottom' },
        ),
    );
    sub.addStringOption((option) =>
      option
        .setName('top_text')
        .setDescription('Words above the QR, or first banner lines in Zone Banner mode. Use | for up to 4 lines.')
        .setRequired(false)
        .setMaxLength(160),
    );
    sub.addStringOption((option) =>
      option
        .setName('side_text')
        .setDescription('Words beside the QR, or next banner lines in Zone Banner mode. Use | for up to 4 lines.')
        .setRequired(false)
        .setMaxLength(160),
    );
    sub.addStringOption((option) =>
      option
        .setName('bottom_text')
        .setDescription('Words below the QR, or last banner lines before the URL. Use | for up to 4 lines.')
        .setRequired(false)
        .setMaxLength(160),
    );
    sub.addStringOption((option) =>
      option
        .setName('color')
        .setDescription('Promo text colour: Cyan, Red, White or #RRGGBB. Default #FFD700.')
        .setRequired(false)
        .setMaxLength(40),
    );
    sub.addIntegerOption((option) =>
      option
        .setName('size')
        .setDescription('Promo text size percent, clamped to 40-150. Default 80.')
        .setRequired(false)
        .setMinValue(10)
        .setMaxValue(300),
    );
    sub.addBooleanOption((option) =>
      option.setName('bold').setDescription('Top-Right QR: wrap promo text in <b> bold. Default false.').setRequired(false),
    );
    sub.addIntegerOption((option) =>
      option
        .setName('interval_minutes')
        .setDescription('Minutes between sends, 1 to 1440. Default 15.')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(1440),
    );
    sub.addStringOption((option) =>
      option
        .setName('hud_mode')
        .setDescription('Top-Right QR in serverbroadcastmessage or a short Zone Banner text. Default Top-Right.')
        .setRequired(false)
        .addChoices(
          { name: 'Top-Right (QR in serverbroadcastmessage)', value: 'top-right' },
          { name: 'Zone Banner (text, no QR)', value: 'zone' },
        ),
    );
    sub.addStringOption((option) =>
      option
        .setName('zone')
        .setDescription('Existing Custom Zone title when hud_mode is Zone Banner.')
        .setRequired(false)
        .setMaxLength(48),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const broadcast = await createQrBroadcast({
      guildId: ctx.guildId,
      connection,
      input: {
        name: ctx.option('name'),
        url: ctx.option('url'),
        qr_position: ctx.option('qr_position'),
        top_text: ctx.option('top_text'),
        side_text: ctx.option('side_text'),
        bottom_text: ctx.option('bottom_text'),
        color: ctx.option('color'),
        size: ctx.option('size'),
        bold: ctx.option('bold'),
        interval_minutes: ctx.option('interval_minutes'),
        hud_mode: ctx.option('hud_mode'),
        zone_name: ctx.option('zone'),
      },
    });
    const layout = qrBroadcastLayout(broadcast);

    await ctx.reply(
      buildQrPreviewPayload({
        url: broadcast.url,
        layout,
        title: `QR broadcast "${broadcast.name}" saved`,
        description: truncate(
          [
            qrBroadcastSummary(broadcast),
            `Next send: <t:${Math.floor(Number(broadcast.next_run_at) / 1000)}:R>`,
            'Test it now with `/qrbroadcast test`, or open `/qrbroadcast panel`.'
          ].join('\n'),
          3900,
        ),
        color: COLORS.success,
        components: [
          row(
            button({
              id: customId('qrbroadcast', 'preview', broadcast.id),
              label: 'Preview QR',
              emoji: icon('preview'),
            }),
          ),
        ],
      }),
    );
  },
};
