import { SlashCommandBuilder } from 'discord.js';
import { assertOwnerAdmin } from '../core/permissions.js';

export default {
  data: new SlashCommandBuilder()
    .setName('card-style')
    .setDescription('Choose Blackjack/Color Clash deck artwork or upload your own deck.')
    .setDMPermission(false),
  access: 'admin',
  async execute(ctx) {
    assertOwnerAdmin(ctx, 'Only the server owner and admins can use Card Style.');
    await ctx.panel('card-style');
  },
};
