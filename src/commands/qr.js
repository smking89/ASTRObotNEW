import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { buildQrLines, sendQrSay } from '../services/qr-code.js';

/**
 * /qr turns a link into a block-character QR code and sends it to game chat
 * (SERVER BROADCAST) or into a custom zone's entry message.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('qr')
    .setDescription('Turn a link into a block-character QR code for game chat or a zone message.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('url').setDescription('The link to encode.').setRequired(true).setMaxLength(300),
    )
    .addStringOption((option) =>
      option
        .setName('promo')
        .setDescription('Words to the right of the QR. Use | between up to 4 lines.')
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
    )
    .addBooleanOption((option) =>
      option.setName('tags').setDescription('Use the <line-height> and <mspace> tags. Dark blocks stay spaces. Default yes.').setRequired(false),
    ),
  access: 'restricted',
  cooldownMs: 10_000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const url = String(ctx.option('url') ?? '').trim();
    const promo = String(ctx.option('promo') ?? '').trim();
    const version = ctx.option('version') ? Number(ctx.option('version')) : null;
    const send = ctx.option('send') !== false;
    const tags = ctx.option('tags') !== false;

    const qr = buildQrLines({ url, promo, version, tags });

    let note = 'Nothing was sent. Run the command again with `send:true` to send it.';
    if (send) {
      const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
      if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

      const reply = await sendQrSay({ connection, lines: qr.lines });
      note = reply ? `Sent to game chat. Console: \`${reply.slice(0, 120)}\`` : 'Sent to game chat.';
    }

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `QR code: ${qr.modules}×${qr.modules} (version ${qr.version})`,
          description: [
            `\`\`\`\n${qr.preview.join('\n')}\n\`\`\``,
            qr.promos.length > 0 ? `Promo lines:\n${qr.promos.map((line) => `• ${line}`).join('\n')}` : null,
            `${qr.rows} text rows · ${qr.width} columns · error correction L · ${url}`,
            note,
            'A custom zone message holds only 100 characters, so the code goes to game chat.',
            tags ? 'Tags are on. If the game prints `<line-height=…>` as text, run it again with `tags:false`.' : null,
          ]
            .filter(Boolean)
            .join('\n'),
          color: COLORS.brand,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
