import { SlashCommandBuilder } from 'discord.js';
import { assertOwnerAdmin } from '../core/permissions.js';

export default {
  data: new SlashCommandBuilder()
    .setName('kit-panel')
    .setDescription('Manage kits: build, price, role, trigger, cooldowns and card style.')
    .setDMPermission(false),
  access: 'admin',
  async execute(ctx) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can use Kit Card Studio.');
    await ctx.panel('kit-panel');
  },
};
