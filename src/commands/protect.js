import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { positionForUser } from '../services/player-pose.js';
import { createProtectBox, deleteProtectBox, listProtectBoxes } from '../services/zones/protect-boxes.js';

export default {
  data: new SlashCommandBuilder()
    .setName('protect')
    .setDescription('Put one Box zone over a build. No building and no building damage inside.')
    .setDMPermission(false)
    .addStringOption((option) => option.setName('name').setDescription('Name for this protect box.').setRequired(false).setMaxLength(20))
    .addIntegerOption((option) =>
      option.setName('width').setDescription('Width in metres (3-200). Default 30.').setRequired(false).setMinValue(3).setMaxValue(200),
    )
    .addIntegerOption((option) =>
      option.setName('depth').setDescription('Depth in metres (3-200). Default 30.').setRequired(false).setMinValue(3).setMaxValue(200),
    )
    .addIntegerOption((option) =>
      option.setName('height').setDescription('Height in metres (3-200). Default 30.').setRequired(false).setMinValue(3).setMaxValue(200),
    )
    .addBooleanOption((option) => option.setName('remove').setDescription('Remove a protect box by name.').setRequired(false))
    .addBooleanOption((option) => option.setName('list').setDescription('List this server\'s protect boxes.').setRequired(false)),
  access: 'restricted',
  cooldownMs: 3000,
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    if (ctx.option('list')) {
      const rows = await listProtectBoxes({ guildId: ctx.guildId });
      await ctx.reply({
        embeds: [
          buildEmbed({
            title: `Protect boxes (${rows.length})`,
            description:
              rows
                .map(
                  (entry) =>
                    `**${entry.name}** · ${entry.size.x}×${entry.size.y}×${entry.size.z} m at (${entry.center.x}, ${entry.center.y}, ${entry.center.z})`,
                )
                .join('\n') || 'No protect boxes yet. Stand at the centre of a build and run `/protect name:base`.',
            color: COLORS.brand,
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const name = ctx.option('name');
    if (!name) throw new ValidationError('Give the protect box a name, or use `list:True` to see the saved ones.');

    if (ctx.option('remove')) {
      const removed = await deleteProtectBox({ guildId: ctx.guildId, connection, name });
      await ctx.reply({
        embeds: [buildEmbed({ title: 'Protect box removed', description: `**${removed.name}** and its zone are gone.`, color: COLORS.success })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // No coordinates are typed: the box grows from the staff member's feet.
    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
    const entry = await createProtectBox({
      guildId: ctx.guildId,
      connection,
      name,
      x: pose.position.x,
      y: pose.position.y,
      z: pose.position.z,
      width: Number(ctx.option('width')) || 30,
      depth: Number(ctx.option('depth')) || 30,
      height: Number(ctx.option('height')) || 30,
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Protect box created',
          description: [
            `**${entry.name}** · ${entry.size.x}×${entry.size.y}×${entry.size.z} m · one Box zone`,
            `Centre (${entry.center.x}, ${entry.center.y}, ${entry.center.z}) · position from **${pose.source}**`,
            'Players cannot build inside, and the build cannot take damage.',
            `Remove it with \`/protect name:${entry.name} remove:True\`.`,
          ].join('\n'),
          color: COLORS.success,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
