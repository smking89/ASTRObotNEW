import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('feature-switches')
    .setDescription('Turn server features on or off for this server.')
    .setDMPermission(false),
  access: 'admin',
  async execute(ctx) {
    await ctx.panel('feature-switches');
  },
};
