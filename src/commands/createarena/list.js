import { MessageFlags } from 'discord.js';
import { describeArena, listArenas } from '../../services/zones/arena-zones.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { truncate } from '../../utils/format.js';

export default {
  name: 'list',
  description: 'Show every arena, its state and who is in its lobby.',
  async execute(ctx) {
    const arenas = await listArenas({ guildId: ctx.guildId });
    const lines = arenas.map((arena) => {
      const inside = (arena.queue ?? []).length > 0 ? (arena.queue ?? []).join(', ') : 'nobody in the lobby';
      return `${describeArena(arena)}\n> ${inside}\n> Popup: ${String(arena.name).replace(/_/g, ' ').toUpperCase()} · ${arena.status === 'live' ? 'live' : 'open'}`;
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: `Arenas (${arenas.length})`,
          description: truncate(lines.join('\n'), 3900) || 'No arenas yet. Stand in a spot and use `/createarena create`.',
          color: COLORS.brand,
          footer: 'AstroBot · arenas',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
