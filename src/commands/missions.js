import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('missions')
    .setDescription('View available, active and completed Astro Journey mission cards.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.panel('missions');
  },
};
