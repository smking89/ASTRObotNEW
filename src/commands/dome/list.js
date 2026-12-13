import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { listDomes } from '../../services/zones/portal-domes.js';

export default {
  name: 'list',
  description: 'List the domes and portals saved for this server.',
  access: 'restricted',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const domes = await listDomes({ guildId: ctx.guildId });

    const description =
      domes.length === 0
        ? 'No domes yet. Make one with `/dome create`.'
        : domes
            .slice(0, 20)
            .map((entry) => {
              const portal = entry.portal ? ` · portal → (${entry.portal.destination.x}, ${entry.portal.destination.y}, ${entry.portal.destination.z})` : '';
              return `**${entry.name}** · ${entry.rings?.length ?? 0} shell(s) · base ${entry.baseRadius}m${portal}`;
            })
            .join('\n');

    await ctx.reply({
      embeds: [buildEmbed({ title: `Domes (${domes.length})`, description, color: COLORS.info })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
