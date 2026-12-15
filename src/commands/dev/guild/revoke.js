import { revokeGuild } from '../../../db/repositories/guilds.js';
import { ValidationError } from '../../../core/errors.js';
import { buildEmbed } from '../../../ui/embeds.js';
import { COLORS } from '../../../config/constants.js';
import { MessageFlags } from 'discord.js';
import { guildChoices, guildLabel, resolveGuildInput } from '../../../utils/guild-picker.js';

export default {
  name: 'revoke',
  description: 'Revoke server installation approval.',
  access: 'developer',
  async autocomplete(ctx) {
    const focused = ctx.interaction.options.getFocused();
    await ctx.interaction.respond(guildChoices(focused, { filter: (guild) => Boolean(guild.approved) }));
  },
  configure(sub) {
    sub.addStringOption((option) =>
      option.setName('guild').setDescription('Pick the server to revoke.').setRequired(true).setMaxLength(100).setAutocomplete(true),
    );
  },
  async execute(ctx) {
    const guild = resolveGuildInput(ctx.option('guild'));
    if (!guild) throw new ValidationError('Pick a server from the list.');

    revokeGuild(guild.id, ctx.userId);

    await ctx.reply({
      embeds: [buildEmbed({ description: `**${guildLabel(guild)}** revoked.`, color: COLORS.warning })],
      flags: MessageFlags.Ephemeral,
    });
  },
};
