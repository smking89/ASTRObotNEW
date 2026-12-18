import { SlashCommandBuilder } from 'discord.js';
import { assertOwnerAdmin } from '../core/permissions.js';

/** /owner opens the Owner Panel, including the Admin Scope button. */
export default {
  data: new SlashCommandBuilder()
    .setName('owner')
    .setDescription('Open the Owner Panel for server owner tools, including Admin Scope.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can open the Owner Panel.');
    await ctx.panel('owner-hub');
  },
};
