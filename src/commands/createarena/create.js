import { MessageFlags } from 'discord.js';
import { runtime } from '../../core/runtime.js';
import { ValidationError } from '../../core/errors.js';
import { positionForUser } from '../../services/player-pose.js';
import { addArena, arenaPopupLine, describeArena } from '../../services/zones/arena-zones.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

/** /createarena create: the lobby is where the staff member stands now. */
export default {
  name: 'create',
  description: 'Make an arena lobby around you. The popup and quick-chat controls are set for you.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Arena name, for example TARGETS').setRequired(true).setMaxLength(20));
    sub.addIntegerOption((option) =>
      option.setName('radius').setDescription('Lobby radius in metres (default 6)').setRequired(false).setMinValue(2).setMaxValue(50),
    );
    sub.addIntegerOption((option) =>
      option.setName('max_players').setDescription('Players in one match (default 4)').setRequired(false).setMinValue(2).setMaxValue(16),
    );
    sub.addStringOption((option) =>
      option.setName('kit').setDescription('Registered kit name given at the spawn').setRequired(false).setMaxLength(40),
    );
    sub.addBooleanOption((option) =>
      option.setName('colors').setDescription('Coloured title in the popup (default True)').setRequired(false),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
    const arena = await addArena({
      guildId: ctx.guildId,
      connection,
      name: ctx.option('name'),
      position: pose.position,
      radius: ctx.option('radius') ?? 6,
      maxPlayers: ctx.option('max_players') ?? 4,
      kitName: ctx.option('kit') ?? null,
      colorPopup: ctx.option('colors') ?? true,
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Arena lobby created',
          color: COLORS.success,
          description: [
            describeArena(arena),
            '',
            '**Popup inside the zone:**',
            `> ${arenaPopupLine({ arena })}`,
            'The title turns red while a match is live. If your build prints the colour tags as text, run `/createarena colors name:' + String(arena.name) + ' enabled:False`.',
            '',
            'Next: stand on the arena pad and run `/createarena spawn`, so a start has somewhere to send players.',
            'Players start the match with quick chat **Move out**, switch public/private with **Be careful**, and leave with **Retreat**.',
          ].join('\n'),
          footer: 'AstroBot · arenas',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
