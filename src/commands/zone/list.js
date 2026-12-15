import { MessageFlags } from 'discord.js';
import { listZones } from '../../services/zone-service.js';
import { listNodeZones } from '../../services/node-spawner-service.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { truncate } from '../../utils/format.js';

export default {
  name: 'list',
  description: 'List every zone and node spawner in this server.',
  async execute(ctx) {
    const zones = listZones(ctx.guildId);
    const nodeZones = listNodeZones(ctx.guildId);
    const shapeLabel = (zone) => {
      if (zone.shape?.type === 'circle') return `sphere ${zone.shape.x}, ${zone.shape.z} · r ${zone.shape.radius}`;
      if (zone.shape?.type === 'box') {
        return `box ${zone.shape.x}, ${zone.shape.z} · ${zone.shape.width}×${zone.shape.height}×${zone.shape.depth}${zone.shape.rotation ? ` · yaw ${zone.shape.rotation}` : ''}`;
      }
      return 'legacy polygon';
    };
    const staffText = zones.map((zone) => `**${zone.name}** · ${zone.mode} · ${shapeLabel(zone)}`).join('\n');
    const nodeText = nodeZones
      .map((zone) => {
        const nextAt = Math.floor(Number(zone.next_spawn_at ?? 0) / 1000);
        const types = zone.allowedNodeTypes.length > 0 ? zone.allowedNodeTypes.join(', ') : 'types not set';
        return `**${zone.name}** · ${zone.shape} / ${zone.size} · ${types} · (${Math.round(zone.anchor.x)}, ${Math.round(zone.anchor.y)}, ${Math.round(zone.anchor.z)}) · ${zone.enabled ? 'On' : 'Off'} · every ${zone.intervalMinutes} min · next ${nextAt > 0 ? `<t:${nextAt}:R>` : 'pending'}`;
      })
      .join('\n');
    const description = truncate(
      [
        staffText ? `**Staff zones (${zones.length})**\n${staffText}` : 'No staff zones yet. Use `/zone add`.',
        nodeText ? `**Node spawners (${nodeZones.length})**\n${nodeText}` : null,
      ]
        .filter(Boolean)
        .join('\n\n'),
      4000,
    );

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Zones',
          color: COLORS.brand,
          description,
          footer: 'AstroBot · zones',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
