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
        .setDescription('Words to show to the right of the middle rows.')
        .setRequired(false)
        .setMaxLength(60),
    )
    .addIntegerOption((option) =>
      option
        .setName('version')
        .setDescription('QR size. Default 2 (25×25). A longer link grows to the smallest code that fits.')
        .setRequired(false)
        .addChoices({ name: '21×21 (version 1)', value: 1 }, { name: '25×25 (version 2)', value: 2 }),
    )
    .addBooleanOption((option) =>
      option.setName('send').setDescription('Send it now. Default yes.').setRequired(false),
    )
    .addBooleanOption((option) =>
      option.setName('tags').setDescription('Wrap the rows in <size> and <line-height> tags. Default yes.').setRequired(false),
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
      note = `Sent to game chat. Console: \`${reply.slice(0, 120) || 'no reply'}\``;
    }

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `QR code: ${qr.modules}×${qr.modules} (version ${qr.version})`,
          description: [
            `\`\`\`\n${qr.plain.join('\n')}\n\`\`\``,
            `${qr.rows} text rows · error correction L · ${url}`,
            note,
            'A custom zone message holds only 100 characters, so the code goes to game chat.',
            tags ? 'Tags are on. If the game prints `<size=…>` as text, run it again with `tags:false`.' : null,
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
