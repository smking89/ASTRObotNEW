import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { colourNames, colourWordLine, resolveColor } from '../config/colour-words.js';

/** /colors: every colour name the bot accepts, plus how the resolver works. */
export default {
  data: new SlashCommandBuilder()
    .setName('colors')
    .setDescription('Show every colour name the bot accepts for signs, zones, teams and branding.')
    .setDMPermission(false)
    .addStringOption((option) =>
      option.setName('search').setDescription('Only show names that contain these words.').setRequired(false).setMaxLength(40),
    ),
  access: 'player',
  async execute(ctx) {
    const query = String(ctx.option('search') ?? '')
      .trim()
      .toLowerCase()
      .replace(/[\s_-]+/g, '');
    const names = colourNames().filter((name) => !query || name.toLowerCase().replace(/[\s_-]+/g, '').includes(query));
    const example = resolveColor('red orange');

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: query ? `Colors matching "${String(ctx.option('search')).trim()}" (${names.length})` : `Colors (${names.length})`,
          description: [
            'Use a name or a hex code anywhere a colour is asked for: `/sign colors:`, `/dome create colors:`, `/booth create color:`, `/team config color:`, `/white-label`, settings and templates.',
            'Spaces, hyphens and underscores do not matter: `Red Orange`, `red-orange` and `lime_green` all work. Any `#RRGGBB` or `RRGGBB` code also works.',
            `Example: \`red orange\` gives ${example.hex} and RCON \`${example.rgb}\`.`,
            '',
            names.length > 0 ? names.join(', ') : 'No colour names match that search.',
          ].join('\n'),
          color: COLORS.brand,
          footer: `${colourWordLine({ limit: 5 })}…`,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
