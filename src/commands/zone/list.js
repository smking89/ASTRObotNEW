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
    const shapeLabel = (zone) => {
      if (zone.shape?.type === 'circle') return `sphere ${zone.shape.x}, ${zone.shape.z} · r ${zone.shape.radius}`;
      if (zone.shape?.type === 'box') {
        return `box ${zone.shape.x}, ${zone.shape.z} · ${zone.shape.width}×${zone.shape.height}×${zone.shape.depth}${zone.shape.rotation ? ` · yaw ${zone.shape.rotation}` : ''}`;
      }
      return 'legacy polygon';
    };

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Staff zones',
          color: COLORS.brand,
          description:
            truncate(zones.map((zone) => `• **${zone.name}** · ${zone.mode} · ${shapeLabel(zone)}`).join('\n'), 4000) ||
            'No zones yet. Use `/zone add`.',
          footer: 'AstroBot · zones',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
