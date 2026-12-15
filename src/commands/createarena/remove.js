import { MessageFlags } from 'discord.js';
import { runtime } from '../../core/runtime.js';
import { ValidationError } from '../../core/errors.js';
import { removeArena } from '../../services/zones/arena-zones.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

export default {
  name: 'remove',
  description: 'Delete an arena and its zone in the world.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Arena name').setRequired(true).setMaxLength(20));
    sub.addBooleanOption((option) => option.setName('confirm').setDescription('Yes, delete it').setRequired(true));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    if (!ctx.option('confirm')) throw new ValidationError('Set `confirm` to True to delete the arena.');

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const arena = await removeArena({ guildId: ctx.guildId, connection, name: ctx.option('name') });

    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `Arena **${String(arena.name).replace(/_/g, ' ')}** and its zone are gone.`,
          color: COLORS.neutral,
          footer: 'AstroBot · arenas',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
