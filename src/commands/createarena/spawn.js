import { MessageFlags } from 'discord.js';
import { runtime } from '../../core/runtime.js';
import { ValidationError } from '../../core/errors.js';
import { positionForUser } from '../../services/player-pose.js';
import { setArenaSpawn } from '../../services/zones/arena-zones.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

/** /createarena spawn: the match spawn is the live point of the staff member. */
export default {
  name: 'spawn',
  description: 'Set an arena spawn where you stand now. A start teleports players here.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Arena name').setRequired(true).setMaxLength(20));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const pose = await positionForUser({ guildId: ctx.guildId, userId: ctx.userId, connection });
    const arena = await setArenaSpawn({ guildId: ctx.guildId, name: ctx.option('name'), position: pose.position });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Arena spawn saved',
          description: `**${String(arena.name).replace(/_/g, ' ')}** sends players to (${arena.spawn.x}, ${arena.spawn.y}, ${arena.spawn.z}).`,
          color: COLORS.success,
          footer: 'AstroBot · arenas',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
