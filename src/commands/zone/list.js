import { MessageFlags } from 'discord.js';
import { listZones } from '../../services/zone-service.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { truncate } from '../../utils/format.js';

export default {
  name: 'list',
  description: 'List every zone in this server.',
  async execute(ctx) {
    const zones = listZones(ctx.guildId);
    const shapeLabel = (zone) =>
      zone.shape?.type === 'circle'
        ? `circle ${zone.shape.x}, ${zone.shape.z} · r ${zone.shape.radius}`
        : `polygon · ${zone.shape?.points?.length ?? 0} points`;

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Staff zones',
          color: COLORS.brand,
          description:
            truncate(zones.map((zone) => `• **${zone.name}** · ${zone.mode} · ${shapeLabel(zone)} · \`${zone.id}\``).join('\n'), 4000) ||
            'No zones yet. Use `/zone add`.',
          footer: 'AstroBot · zones',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
