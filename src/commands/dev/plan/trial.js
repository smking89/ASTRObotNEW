import { MessageFlags } from 'discord.js';
import { restoreProTrial, guildPlan } from '../../../services/plan-service.js';
import { listGuilds } from '../../../db/repositories/guilds.js';
import { ValidationError } from '../../../core/errors.js';
import { buildEmbed } from '../../../ui/embeds.js';
import { COLORS } from '../../../config/constants.js';
import { relativeTimestamp } from '../../../utils/format.js';
import { guildChoices, guildLabel, resolveGuildInput } from '../../../utils/guild-picker.js';

function unknownGuildText(input) {
  const names = listGuilds({ limit: 250 })
    .map(guildLabel)
    .slice(0, 12);
  return `No server matches **${input}**.${
    names.length > 0 ? ` Known servers: ${names.join(', ')}.` : ''
  } Pick one from the list or type a server name.`;
}

export default {
  name: 'trial',
  description: 'Reset a server trial and turn Pro back on for a set number of days.',
  access: 'developer',
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused();
    await ctx.interaction.respond(guildChoices(focused));
  },
  configure(sub) {
    sub.addStringOption((option) =>
      option
        .setName('guild')
        .setDescription('Pick a server, or type its name set with /server-name.')
        .setRequired(true)
        .setMaxLength(60)
        .setAutocomplete(true),
    );
    sub.addIntegerOption((option) =>
      option.setName('days').setDescription('Trial length in days (default 14)').setMinValue(1).setMaxValue(3650),
    );
  },
  async execute(ctx) {
    const input = String(ctx.option('guild') ?? '').trim();
    const guild = resolveGuildInput(input);
    if (!guild) throw new ValidationError(unknownGuildText(input));
    const guildId = guild.id;
    const label = guildLabel(guild);
    const days = Number(ctx.option('days') ?? 14);
    const plan = restoreProTrial({ guildId, days, actorId: ctx.userId });
    const current = guildPlan(guildId);

    await ctx.reply({
      embeds: [
        buildEmbed({
          title: '🎁 Trial restored',
          color: COLORS.success,
          description: `**${label}** is on **${current.label}** again until ${relativeTimestamp(plan.expiresAt, 'f')}.`,
          fields: [
            { name: 'Trial length', value: `${days} day(s)`, inline: true },
            { name: 'Source', value: 'trial', inline: true },
            { name: 'Expires', value: relativeTimestamp(plan.expiresAt, 'R'), inline: true },
            {
              name: 'Note',
              value: 'This resets the one-time trial ledger. All Pro features turn on at once.',
              inline: false,
            },
          ],
          footer: 'Developer · plan trial restore',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
