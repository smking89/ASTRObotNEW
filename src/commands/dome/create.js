import { MessageFlags } from 'discord.js';
import { ValidationError } from '../../core/errors.js';
import { createLayeredDome } from '../../services/zones/portal-domes.js';
import { positionForUser } from '../../services/player-pose.js';
import { runtime } from '../../core/runtime.js';
import { domeView } from '../../ui/tp-views.js';

export default {
  name: 'create',
  description: 'Make a 1-3 colour layered dome at your feet. Add a portal with the Gather POS button.',
  access: 'restricted',
  configure(builder) {
    builder
      .addStringOption((option) => option.setName('name').setDescription('Dome or portal name.').setRequired(true).setMaxLength(20))
      .addNumberOption((option) => option.setName('radius').setDescription('Base radius in metres (more than 1).').setRequired(true).setMinValue(2))
      .addStringOption((option) =>
        option
          .setName('colors')
          .setDescription('1-3 colours by name (red orange, sky blue, blurple…) or hex. Outer last.')
          .setRequired(false)
          .setMaxLength(120),
      )
      .addNumberOption((option) => option.setName('ring_step').setDescription('Metres between shells (default 3).').setRequired(false).setMinValue(0.5))
      .addBooleanOption((option) => option.setName('allow_pvp').setDescription('Allow PvP inside the dome (default off).').setRequired(false))
      .addBooleanOption((option) =>
        option.setName('portal').setDescription('Make this a portal. Set the destination with the Gather POS button.').setRequired(false),
      );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    // The dome grows from the staff member's feet. There is no coordinate
    // option: the bot reads the live position from the server.
    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });

    const entry = await createLayeredDome({
      guildId: ctx.guildId,
      connection,
      domeName: ctx.option('name'),
      x: pose.position.x,
      y: pose.position.y,
      z: pose.position.z,
      baseRadius: Number(ctx.option('radius')),
      colors: ctx.option('colors') || 'cyan',
      ringStep: Number(ctx.option('ring_step')) || 3,
      zoneSettings: { allowPvp: Boolean(ctx.option('allow_pvp')) },
    });

    await ctx.reply({
      ...domeView({
        dome: entry,
        notice: `Dome built around **${pose.gamertag}** · position from **${pose.source}**. ${
          ctx.option('portal')
            ? 'Stand where players should arrive, then press **Gather POS here** to turn it into a portal.'
            : 'Add a portal later with the same button.'
        }`,
      }),
      flags: MessageFlags.Ephemeral,
    });
  },
};
