import { MessageFlags } from 'discord.js';
import { runtime } from '../../core/runtime.js';
import { arenaPopupForDiscord, arenaPopupLine, setArenaPopup } from '../../services/zones/arena-zones.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

/**
 * /createarena popup: the words inside the zone banner.
 * Tokens stay live: {title} {state} {count} {max} {mode} {start} {toggle} {leave} {timer}.
 * Type `\n` for a new line. `<color=#hex>` tags are kept.
 */
export default {
  name: 'popup',
  description: 'Set the words inside the arena popup, with live counts and timer.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Arena name').setRequired(true).setMaxLength(20));
    sub.addStringOption((option) =>
      option
        .setName('text')
        .setDescription('Use {title} {count} {state} {timer} \\n <color=#hex>. Type reset for default.')
        .setRequired(true)
        .setMaxLength(100),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const raw = String(ctx.option('text') ?? '').trim();
    const arena = await setArenaPopup({
      guildId: ctx.guildId,
      connection,
      name: ctx.option('name'),
      text: raw.toLowerCase() === 'reset' ? null : raw,
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Arena popup saved',
          description: [
            `**${String(arena.name).replace(/_/g, ' ')}** now sends:`,
            `> ${arenaPopupForDiscord(arenaPopupLine({ arena })).replace(/\n/g, '\n> ')}`,
            'Walk into the zone to see it.',
          ].join('\n'),
          color: COLORS.success,
          footer: 'AstroBot · arenas',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
