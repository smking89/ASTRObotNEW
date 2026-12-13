import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { boothOccupants, listBooths } from '../../services/zones/box-booths.js';

export default {
  name: 'list',
  description: 'List the booths on this server and who is inside each one.',
  access: 'restricted',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const booths = await listBooths({ guildId: ctx.guildId });

    const description =
      booths.length === 0
        ? 'No booths yet. Stand on a foundation and run `/booth create`.'
        : booths
            .slice(0, 20)
            .map((booth) => {
              const inside = boothOccupants(ctx.guildId, booth.name);
              const kit = booth.kitName ?? (booth.actionType === 'kit' ? booth.actionData : null);
              const destination = booth.teleportData ?? (['teleport', 'both'].includes(booth.actionType) ? booth.actionData : null);
              const action = [kit ? `kit ${kit}` : null, destination ? `teleport (${destination})` : null].filter(Boolean).join(' + ') || 'queue';
              return `**${booth.name}** · ${booth.widthTiles}×${booth.depthTiles}×${booth.heightTiles} tiles · ${booth.color} · ${action} · ${inside.length > 0 ? `inside: ${inside.join(', ')}` : 'empty'}`;
            })
            .join('\n');

    await ctx.reply({
      embeds: [buildEmbed({ title: `Booths (${booths.length})`, description, color: COLORS.info })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
