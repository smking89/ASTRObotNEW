import { MessageFlags } from 'discord.js';
import { runtime } from '../../core/runtime.js';
import { arenaPopupForDiscord, arenaPopupLine, arenaTimerSeconds, formatArenaTimer, setArenaMinutes } from '../../services/zones/arena-zones.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

/** /createarena timer: the length of a match in minutes. */
export default {
  name: 'timer',
  description: 'Set how many minutes an arena match lasts. The lobby reopens when the timer ends.',
  configure(sub) {
    sub.addStringOption((option) => option.setName('name').setDescription('Arena name').setRequired(true).setMaxLength(20));
    sub.addIntegerOption((option) =>
      option.setName('minutes').setDescription('Match length in minutes (1 to 60)').setRequired(true).setMinValue(1).setMaxValue(60),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const arena = await setArenaMinutes({
      guildId: ctx.guildId,
      connection,
      name: ctx.option('name'),
      minutes: ctx.option('minutes'),
    });

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: 'Arena timer saved',
          description: [
            `**${String(arena.name).replace(/_/g, ' ')}** now runs for ${arena.matchMinutes} min.`,
            arena.status === 'live'
              ? `The current match ends in ${formatArenaTimer(arenaTimerSeconds(arena))}.`
              : 'The next match uses this timer.',
            `> ${arenaPopupForDiscord(arenaPopupLine({ arena })).replace(/\n/g, '\n> ')}`,
          ].join('\n'),
          color: COLORS.success,
          footer: 'AstroBot · arenas',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
