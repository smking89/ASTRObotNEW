import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('community')
    .setDescription('Community hub: contracts, war map, passport, event requests, director, heatmap and map maker.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    await ctx.panel('community');
  },
};
