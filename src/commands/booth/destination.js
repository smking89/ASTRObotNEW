import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { runtime } from '../../core/runtime.js';
import { clearBoothDestination, setBoothDestination } from '../../services/zones/box-booths.js';

export default {
  name: 'destination',
  description: 'Set or clear a booth teleport target by coordinates. No linked account needed.',
  access: 'restricted',
  cooldownMs: 3000,
  configure(builder) {
    builder
      .addStringOption((option) => option.setName('name').setDescription('Booth name.').setRequired(true).setMaxLength(20))
      .addBooleanOption((option) => option.setName('clear').setDescription('Remove the teleport target. The kit stays.').setRequired(false))
      .addNumberOption((option) => option.setName('x').setDescription('Destination X.').setRequired(false))
      .addNumberOption((option) => option.setName('y').setDescription('Destination Y, above the ground.').setRequired(false))
      .addNumberOption((option) => option.setName('z').setDescription('Destination Z.').setRequired(false));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const name = ctx.option('name');
    if (ctx.option('clear')) {
      if (ctx.option('x') !== null || ctx.option('y') !== null || ctx.option('z') !== null) {
        throw new ValidationError('Use `clear` alone, or give all three coordinates.');
      }
      const booth = await clearBoothDestination({ guildId: ctx.guildId, connection, boothName: name });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Booth teleport cleared',
            description: [
              `**${booth.name}** no longer teleports on entry.`,
              booth.kitName ? `Kit **${booth.kitName}** still comes on entry.` : 'No kit on entry.',
            ].join('\n'),
            color: COLORS.success,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const x = ctx.option('x');
    const y = ctx.option('y');
    const z = ctx.option('z');
    if (x === null || y === null || z === null) {
      throw new ValidationError('Give all three of x, y and z, or set `clear:True` to remove the teleport.');
    }

    const booth = await setBoothDestination({
      guildId: ctx.guildId,
      connection,
      boothName: name,
      x: Number(x),
      y: Number(y),
      z: Number(z),
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Booth destination set',
          description: [
            `**${booth.name}** now sends players to **(${booth.teleportData})**.`,
            booth.kitName ? `Kit **${booth.kitName}** still comes on entry.` : 'No kit on entry.',
            'Clear it with `/booth destination clear:True`, or change it with new coordinates.',
          ].join('\n'),
          color: COLORS.success,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
