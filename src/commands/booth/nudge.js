import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { runtime } from '../../core/runtime.js';
import { nudgeBoxBooth } from '../../services/zones/box-booths.js';

export default {
  name: 'nudge',
  description: 'Shift a booth by small steps so its glow lines up with the walls.',
  access: 'restricted',
  configure(builder) {
    builder
      .addStringOption((option) => option.setName('name').setDescription('Booth name.').setRequired(true).setMaxLength(20))
      .addNumberOption((option) => option.setName('x').setDescription('Move X by metres, for example 0.1 or -0.1.').setRequired(false))
      .addNumberOption((option) => option.setName('y').setDescription('Move Y by metres.').setRequired(false))
      .addNumberOption((option) => option.setName('z').setDescription('Move Z by metres.').setRequired(false))
      .addNumberOption((option) => option.setName('yaw').setDescription('Turn by degrees, for example 1 or -1.').setRequired(false));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const booth = await nudgeBoxBooth({
      guildId: ctx.guildId,
      connection,
      boothName: ctx.option('name'),
      dx: Number(ctx.option('x')) || 0,
      dy: Number(ctx.option('y')) || 0,
      dz: Number(ctx.option('z')) || 0,
      dyaw: Number(ctx.option('yaw')) || 0,
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `**${booth.name}** is now at (${booth.x}, ${booth.y}, ${booth.z}) · yaw ${booth.yaw}°.`,
          color: COLORS.success,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
