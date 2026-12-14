import { MessageFlags } from 'discord.js';
import { restoreProTrial, guildPlan } from '../../../services/plan-service.js';
import { getGuild, getGuildSettings, listGuilds } from '../../../db/repositories/guilds.js';
import { ValidationError } from '../../../core/errors.js';
import { buildEmbed } from '../../../ui/embeds.js';
import { COLORS } from '../../../config/constants.js';
import { relativeTimestamp } from '../../../utils/format.js';

function guildLabel(guild) {
  const custom = String(getGuildSettings(guild.id).serverName ?? '').trim();
  return custom || String(guild.name ?? guild.id);
}

/** Accepts a server ID or the name the owner set with /server-name. */
function resolveGuild(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  if (/^\d{15,25}$/.test(text)) return getGuild(text);
  const matches = listGuilds({ limit: 250 }).filter((guild) => {
    const custom = String(getGuildSettings(guild.id).serverName ?? '').trim();
    return (
      (custom && custom.toLowerCase() === text.toLowerCase()) ||
      String(guild.name ?? '').toLowerCase() === text.toLowerCase()
    );
  });
  return matches.length === 1 ? matches[0] : null;
}

function unknownGuildText(input) {
  const names = listGuilds({ limit: 250 })
    .map(guildLabel)
    .slice(0, 12);
  return `No server matches **${input}**.${
    names.length > 0 ? ` Known servers: ${names.join(', ')}.` : ''
  } Use a server ID or set a name with /server-name.`;
}

export default {
  name: 'trial',
  description: 'Reset a server trial and turn Pro back on for a set number of days.',
  access: 'developer',
  configure(sub) {
    sub.addStringOption((option) =>
      option.setName('guild').setDescription('Server name (as set with /server-name) or server ID').setRequired(true).setMaxLength(60),
    );
    sub.addIntegerOption((option) =>
      option.setName('days').setDescription('Trial length in days (default 14)').setMinValue(1).setMaxValue(3650),
    );
  },
  async execute(ctx) {
    const input = String(ctx.option('guild') ?? '').trim();
    const guild = resolveGuild(input);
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
          description: `**${label}** (\`${guildId}\`) is on **${current.label}** again until ${relativeTimestamp(plan.expiresAt, 'f')}.`,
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
