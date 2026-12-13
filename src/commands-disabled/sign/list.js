import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { listSigns } from '../../services/zones/neon-signs.js';

export default {
  name: 'list',
  description: 'List your signs, or all signs in this server if you are staff.',
  access: 'player',
  configure(builder) {
    builder.addBooleanOption((option) =>
      option.setName('all').setDescription('Staff only: list every sign in this server.').setRequired(false),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const isStaff = ctx.grants?.has?.('restricted') || ctx.grants?.has?.('admin');
    const all = Boolean(ctx.option('all')) && isStaff;
    const signs = await listSigns({ guildId: ctx.guildId, ownerDiscordId: all ? null : ctx.userId });

    if (signs.length === 0) {
      await ctx.reply({
        embeds: [buildEmbed({ description: all ? 'No signs in this server.' : 'You have no signs. Make one with `/sign create`.', color: COLORS.neutral })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const lines = signs.slice(0, 20).map((entry) => {
      const expiry = entry.expiresAt ? `<t:${Math.floor(Number(entry.expiresAt) / 1000)}:R>` : 'permanent';
      return `**${entry.name}** · \`${entry.text}\` · ${entry.zoneNames?.length ?? 0} zones · expires ${expiry}`;
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: all ? `Signs in this server (${signs.length})` : `Your signs (${signs.length})`,
          description: lines.join('\n') + (signs.length > 20 ? `\n…and ${signs.length - 20} more.` : ''),
          color: COLORS.info,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
