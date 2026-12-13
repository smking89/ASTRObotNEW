import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { ValidationError } from '../../core/errors.js';
import { createLayeredDome } from '../../services/zones/portal-domes.js';
import { positionForUser } from '../../services/player-pose.js';
import { runtime } from '../../core/runtime.js';

export default {
  name: 'create',
  description: 'Make a 1-3 colour layered dome, optionally with a teleport destination.',
  access: 'restricted',
  configure(builder) {
    builder
      .addStringOption((option) => option.setName('name').setDescription('Dome or portal name.').setRequired(true).setMaxLength(20))
      .addNumberOption((option) => option.setName('radius').setDescription('Base radius in metres (more than 1).').setRequired(true).setMinValue(2))
      .addNumberOption((option) => option.setName('x').setDescription('Centre X. Leave blank to use your position.').setRequired(false))
      .addNumberOption((option) => option.setName('y').setDescription('Centre Y. Leave blank to use your position.').setRequired(false))
      .addNumberOption((option) => option.setName('z').setDescription('Centre Z. Leave blank to use your position.').setRequired(false))
      .addStringOption((option) => option.setName('colors').setDescription('#FFFFFF,#00FFFF,#0055FF (1-3, outer last).').setRequired(false).setMaxLength(60))
      .addNumberOption((option) => option.setName('ring_step').setDescription('Metres between shells (default 3).').setRequired(false).setMinValue(0.5))
      .addNumberOption((option) => option.setName('dest_x').setDescription('Portal destination X. All three destination fields make it a portal.').setRequired(false))
      .addNumberOption((option) => option.setName('dest_y').setDescription('Portal destination Y.').setRequired(false))
      .addNumberOption((option) => option.setName('dest_z').setDescription('Portal destination Z.').setRequired(false))
      .addBooleanOption((option) => option.setName('allow_pvp').setDescription('Allow PvP inside the dome (default off).').setRequired(false));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const destX = ctx.option('dest_x');
    const destY = ctx.option('dest_y');
    const destZ = ctx.option('dest_z');
    const hasDestination = destX !== null || destY !== null || destZ !== null;
    if (hasDestination && (destX === null || destY === null || destZ === null)) {
      throw new ValidationError('Give all three destination fields, or none.');
    }

    const name = ctx.option('name');
    const x = ctx.option('x');
    const y = ctx.option('y');
    const z = ctx.option('z');
    let centre;
    if (x === null && y === null && z === null) {
      centre = (await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection })).position;
    } else if (x !== null && y !== null && z !== null) {
      centre = { x: Number(x), y: Number(y), z: Number(z) };
    } else {
      throw new ValidationError('Give all three of x, y and z, or leave all three blank to use your position.');
    }

    const entry = await createLayeredDome({
      guildId: ctx.guildId,
      connection,
      domeName: name,
      x: centre.x,
      y: centre.y,
      z: centre.z,
      baseRadius: Number(ctx.option('radius')),
      colors: ctx.option('colors') || 'cyan',
      ringStep: Number(ctx.option('ring_step')) || 3,
      zoneSettings: { allowPvp: Boolean(ctx.option('allow_pvp')) },
      portal: hasDestination
        ? {
            name,
            enterMessage: `[PORTAL:${name}]`,
            leaveMessage: `Leaving ${name}.`,
            destination: { x: Number(destX), y: Number(destY), z: Number(destZ) },
          }
        : null,
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: entry.portal ? 'Portal dome created' : 'Dome created',
          description: [
            `**${entry.name}** at (${entry.center.x}, ${entry.center.y}, ${entry.center.z})`,
            `${entry.rings.length} shell(s): ${entry.rings.map((ring) => `${ring.radius}m ${ring.color}`).join(' → ')}`,
            entry.portal ? `Enter message \`[PORTAL:${entry.name}]\` → (${entry.portal.destination.x}, ${entry.portal.destination.y}, ${entry.portal.destination.z})` : 'No portal destination.',
            `Delete with \`/dome delete name:${entry.name}\`.`,
          ].join('\n'),
          color: COLORS.success,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
