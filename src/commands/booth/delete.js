import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { runtime } from '../../core/runtime.js';
import { deleteBoxBooth } from '../../services/zones/box-booths.js';

export default {
  name: 'delete',
  description: 'Remove a booth zone and its saved settings.',
  access: 'restricted',
  configure(builder) {
    builder.addStringOption((option) => option.setName('name').setDescription('Booth name.').setRequired(true).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const booth = await deleteBoxBooth({ guildId: ctx.guildId, connection, boothName: ctx.option('name') });
    await ctx.reply({
      embeds: [buildEmbed({ description: `Deleted booth **${booth.name}**.`, color: COLORS.success })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
