import { ButtonStyle, MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { runtime } from '../../core/runtime.js';
import { positionForUser } from '../../services/player-pose.js';
import { createBoxBooth } from '../../services/zones/box-booths.js';
import { button, customId, row } from '../../ui/components.js';

export default {
  name: 'create',
  description: 'Make a glowing booth at your feet. Only the name is needed.',
  access: 'restricted',
  cooldownMs: 5000,
  configure(builder) {
    builder
      .addStringOption((option) => option.setName('name').setDescription('Booth name, for example queue1.').setRequired(true).setMaxLength(20))
      .addStringOption((option) => option.setName('color').setDescription('Glow colour. Default cyan.').setRequired(false).setMaxLength(20))
      .addIntegerOption((option) => option.setName('width').setDescription('Width in 3 m tiles. Default 1.').setRequired(false).setMinValue(1).setMaxValue(20))
      .addIntegerOption((option) => option.setName('depth').setDescription('Depth in 3 m tiles. Default 1.').setRequired(false).setMinValue(1).setMaxValue(20))
      .addIntegerOption((option) => option.setName('height').setDescription('Height in 3 m tiles. Default 1.').setRequired(false).setMinValue(1).setMaxValue(20))
      .addStringOption((option) =>
        option.setName('kit').setDescription('Kit to give on entry. Start typing to see your kits.').setRequired(false).setMaxLength(60).setAutocomplete(true),
      )
      .addBooleanOption((option) => option.setName('teleport').setDescription('Add a teleport. Set the destination with the Gather POS button.').setRequired(false));
  },
  /** Shows the guild's registered kits while the user types the kit name. */
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused(true);
    if (focused.name !== 'kit') {
      await ctx.interaction.respond([]);
      return;
    }
    const search = String(focused.value ?? '').toLowerCase();
    const kits = (ctx.guildConfig?.misc?.kits ?? [])
      .filter((kit) => String(kit.name).toLowerCase().includes(search))
      .slice(0, 25)
      .map((kit) => ({ name: String(kit.name).slice(0, 100), value: String(kit.name).slice(0, 100) }));
    await ctx.interaction.respond(kits);
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const kit = ctx.option('kit');
    const kits = ctx.guildConfig?.misc?.kits ?? [];
    if (kit && !kits.some((entry) => String(entry.name).toLowerCase() === String(kit).toLowerCase())) {
      throw new ValidationError(`Kit **${kit}** is not registered. Pick a kit from the list, or add it in /kit-panel.`);
    }

    // The booth grows from the staff member's feet. There is no coordinate
    // option: the bot reads the live position from the server.
    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });

    const booth = await createBoxBooth({
      guildId: ctx.guildId,
      connection,
      boothName: ctx.option('name'),
      playerX: pose.position.x,
      playerY: pose.position.y,
      playerZ: pose.position.z,
      yawDegrees: pose.yaw ?? 0,
      // The live yaw picks the nearest 90 degree step; free angles wait for a test.
      snap: true,
      widthTiles: Number(ctx.option('width')) || 1,
      depthTiles: Number(ctx.option('depth')) || 1,
      heightTiles: Number(ctx.option('height')) || 1,
      color: ctx.option('color') || 'cyan',
      kitName: kit,
      teleport: Boolean(ctx.option('teleport')),
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Booth created',
          description: [
            `**${booth.name}** · ${booth.widthTiles}×${booth.depthTiles} tiles · ${booth.heightTiles} tile(s) high`,
            `Box ${booth.sizeX}×${booth.sizeY}×${booth.sizeZ} m at (${booth.x}, ${booth.y}, ${booth.z})`,
            `Position from **${pose.source}**${pose.yaw == null ? '' : ` · yaw **${Math.round(pose.yaw)}°**`}.`,
            booth.kitName ? `Kit **${booth.kitName}** on entry` : 'No kit on entry',
            booth.teleportData
              ? `Teleport to **(${booth.teleportData})**.`
              : 'Stand at the destination and press **Gather POS here** to add the teleport.',
            `Remove it with \`/booth delete name:${booth.name}\`.`,
          ].join('\n'),
          color: COLORS.success,
        }),
      ],
      components: [
        row(
          button({
            id: customId('tp', 'booth-save', booth.name),
            label: 'Gather POS here',
            emoji: '📍',
            style: ButtonStyle.Primary,
          }),
          button({
            id: customId('tp', 'booth-move', booth.name),
            label: 'Move booth here',
            emoji: '📦',
          }),
          button({
            id: customId('tp', 'booth-messages', booth.name),
            label: 'Messages',
            emoji: '💬',
          }),
          button({
            id: customId('tp', 'booth-go', booth.name),
            label: 'Teleport me there',
            emoji: '🎯',
          }),
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
