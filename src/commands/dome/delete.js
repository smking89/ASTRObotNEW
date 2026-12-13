import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { deleteDome } from '../../services/zones/portal-domes.js';
import { runtime } from '../../core/runtime.js';

export default {
  name: 'delete',
  description: 'Delete a dome and all of its shells.',
  access: 'restricted',
  configure(builder) {
    builder.addStringOption((option) => option.setName('name').setDescription('Dome name.').setRequired(true).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const entry = await deleteDome({ guildId: ctx.guildId, connection, domeName: ctx.option('name') });
    if (!entry) throw new ValidationError('Dome not found.');

    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `Deleted **${entry.name}** (${entry.rings?.length ?? 0} shell(s)).`,
          color: COLORS.success,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
