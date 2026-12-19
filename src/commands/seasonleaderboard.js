import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('seasonleaderboard')
    .setDescription('Show seasonal rankings from verified Astro Journey accomplishments.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.panel('seasonleaderboard');
  },
};
