import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('season')
    .setDescription('Show the current Astro Journey season, remaining time and rewards.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.panel('season');
  },
};
