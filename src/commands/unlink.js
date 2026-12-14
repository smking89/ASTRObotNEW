import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { getLink, removeLinkEverywhere } from '../db/repositories/links.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { syncUserLinkRolesEverywhere } from '../services/platform-role-service.js';

export default {
  data: new SlashCommandBuilder()
    .setName('unlink')
    .setDescription('Unlink your gaming account from your Discord account.')
    .setDMPermission(false),
  access: 'player',
  defer: 'ephemeral',
  async execute(ctx) {
    const link = getLink(ctx.guildId, ctx.userId);
    if (!link) throw new ValidationError('You do not have a linked console account.');

    removeLinkEverywhere(ctx.userId);
    // The link is gone on every server, so the roles follow it there too. The
    // service caps the fan-out so a large bot does not open too many writes.
    await syncUserLinkRolesEverywhere({ client: ctx.client, userId: ctx.userId, linked: false });

    await ctx.reply({
      embeds: [
        buildEmbed({
          description: `Unlinked **${link.gamertag}** (${link.platform}) from every server. Playtime rewards, killfeeds and shop delivery pause until you link again.`,
          color: COLORS.neutral,
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
