import { SlashCommandBuilder } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { ensureOwnerAccess } from '../services/partner-board-access.js';

/** Server owners: post and accept cross-server partner offers. */
export default {
  data: new SlashCommandBuilder()
    .setName('partners')
    .setDescription('Post or accept a cross-server partnership (server owner only).')
    .setDMPermission(false),
  access: 'admin',
  panel: { id: 'partners' },
  async execute(ctx) {
    if (!ctx.guild?.ownerId || String(ctx.guild.ownerId) !== String(ctx.userId)) {
      throw new ValidationError('Only the server owner can use the partner board.');
    }
    // Give the owner read access to the dev-server board, then open the panel.
    await ensureOwnerAccess(ctx.client, ctx.userId).catch(() => false);
    return ctx.panel('partners');
  },
};
