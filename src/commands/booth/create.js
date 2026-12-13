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
  description: 'Make a glowing booth at your feet, or at x/y/z. Only the name is needed.',
  access: 'restricted',
  cooldownMs: 5000,
  configure(builder) {
    builder
      .addStringOption((option) => option.setName('name').setDescription('Booth name, for example queue1.').setRequired(true).setMaxLength(20))
      .addNumberOption((option) => option.setName('x').setDescription('Centre X. Leave blank to use your position.').setRequired(false))
      .addNumberOption((option) => option.setName('y').setDescription('Floor Y. Leave blank to use your position.').setRequired(false))
      .addNumberOption((option) => option.setName('z').setDescription('Centre Z. Leave blank to use your position.').setRequired(false))
      .addStringOption((option) => option.setName('color').setDescription('Glow colour. Default cyan.').setRequired(false).setMaxLength(20))
      .addIntegerOption((option) => option.setName('width').setDescription('Width in 3 m tiles. Default 1.').setRequired(false).setMinValue(1).setMaxValue(20))
      .addIntegerOption((option) => option.setName('depth').setDescription('Depth in 3 m tiles. Default 1.').setRequired(false).setMinValue(1).setMaxValue(20))
      .addIntegerOption((option) => option.setName('height').setDescription('Height in 3 m tiles. Default 1.').setRequired(false).setMinValue(1).setMaxValue(20))
      .addStringOption((option) =>
        option.setName('kit').setDescription('Kit to give on entry. Start typing to see your kits.').setRequired(false).setMaxLength(60).setAutocomplete(true),
      )
      .addBooleanOption((option) => option.setName('teleport').setDescription('Add a teleport. Set the destination with Gather POS after creation.').setRequired(false));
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

    const x = ctx.option('x');
    const y = ctx.option('y');
    const z = ctx.option('z');
    let position;
    let yaw = null;
    let positionSource = 'x/y/z options';
    if (x === null && y === null && z === null) {
      const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection, withYaw: true });
      position = pose.position;
      yaw = pose.yaw;
      positionSource = pose.source;
    } else if (x !== null && y !== null && z !== null) {
      position = { x: Number(x), y: Number(y), z: Number(z) };
    } else {
      throw new ValidationError('Give all three of x, y and z, or leave all three blank to use your position.');
    }

    const booth = await createBoxBooth({
      guildId: ctx.guildId,
      connection,
      boothName: ctx.option('name'),
      playerX: position.x,
      playerY: position.y,
      playerZ: position.z,
      yawDegrees: yaw ?? 0,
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
            `Position from **${positionSource}**${yaw == null ? '' : ` · yaw **${Math.round(yaw)}°**`}.`,
            booth.kitName ? `Kit **${booth.kitName}** on entry` : 'No kit on entry',
            booth.teleportData
              ? `Teleport to **(${booth.teleportData})**.`
              : 'Stand at the destination, then press **Gather POS destination** to add the teleport.',
            `Remove it with \`/booth delete name:${booth.name}\`.`,
          ].join('\n'),
          color: COLORS.success,
        }),
      ],
      components: [
        row(
          button({
            id: customId('tp', 'booth-save', booth.name),
            label: 'Gather POS destination',
            emoji: '📍',
            style: ButtonStyle.Primary,
          }),
        ),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
