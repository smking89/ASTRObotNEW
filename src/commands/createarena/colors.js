import { MessageFlags } from 'discord.js';
import { runtime } from '../../core/runtime.js';
import { arenaPopupLine, setArenaColors } from '../../services/zones/arena-zones.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

/**
 * /createarena colors: the popup line takes `#rrggbb` tags, which the console
 * keeps. A build that prints the tags as text can turn them off here.
 */
export default {
  name: 'colors',
  description: 'Turn the coloured title in the zone popup on or off.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Arena name').setRequired(true).setMaxLength(20));
    sub.addBooleanOption((option) => option.setName('enabled').setDescription('True for a coloured title, False for plain text').setRequired(true));
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const arena = await setArenaColors({
      guildId: ctx.guildId,
      connection,
      name: ctx.option('name'),
      enabled: Boolean(ctx.option('enabled')),
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: arena.colorPopup ? 'Popup colour on' : 'Popup colour off',
          description: [
            `**${String(arena.name).replace(/_/g, ' ')}** now sends:`,
            `> ${arenaPopupLine({ arena })}`,
            arena.colorPopup ? '' : 'Tags are off, so the line is plain text.',
            'Walk into the zone to see the popup.',
          ]
            .filter(Boolean)
            .join('\n'),
          color: COLORS.success,
          footer: 'AstroBot · arenas',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
