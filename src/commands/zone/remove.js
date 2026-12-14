import { MessageFlags } from 'discord.js';
import { removeZone } from '../../services/zone-service.js';
import { ValidationError } from '../../core/errors.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

export default {
  name: 'remove',
  description: 'Remove a zone by its id.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('id').setDescription('Zone id from /zone list').setRequired(true).setMaxLength(60));
  },
  async execute(ctx) {
    const removed = removeZone(ctx.guildId, String(ctx.option('id')).trim());
    if (!removed) throw new ValidationError('No zone with that id in this server.');

    await ctx.reply({
      embeds: [buildEmbed({ description: 'Zone removed.', color: COLORS.neutral })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
