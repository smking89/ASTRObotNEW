import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { findSign, listSigns } from '../../services/zones/neon-signs.js';

function expiryLine(expiresAt) {
  if (!expiresAt) return 'Never expires';
  return `<t:${Math.floor(Number(expiresAt) / 1000)}:R> (<t:${Math.floor(Number(expiresAt) / 1000)}:f>)`;
}

export default {
  name: 'info',
  description: 'Show your sign: text, position, colours and expiry.',
  access: 'player',
  configure(builder) {
    builder.addStringOption((option) => option.setName('name').setDescription('Sign name. Leave blank for your own sign.').setRequired(false).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    let entry = null;

    if (ctx.option('name')) {
      entry = await findSign({ guildId: ctx.guildId, signName: ctx.option('name') });
    } else {
      const own = await listSigns({ guildId: ctx.guildId, ownerDiscordId: ctx.userId });
      entry = own[0] ?? null;
    }

    if (!entry) throw new ValidationError('No sign found. Make one with `/sign create`.');

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `Sign ${entry.name}`,
          description: [
            `**${entry.text}**`,
            `Position (${entry.anchor.x}, ${entry.anchor.y}, ${entry.anchor.z}) · yaw ${entry.yaw}° · scale ${entry.scale}`,
            `Colours ${entry.colors?.join(' → ')} · ${entry.gradientMode} · ${entry.zoneNames?.length ?? 0} zones`,
            `Owner: ${entry.ownerDiscordId ? `<@${entry.ownerDiscordId}>` : 'server'}`,
            `Created <t:${Math.floor(Number(entry.createdAt) / 1000)}:R>`,
            `Expires: ${expiryLine(entry.expiresAt)}`,
          ].join('\n'),
          color: COLORS.info,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
