import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('journey')
    .setDescription('Show your Astro Journey season level, journey points and milestone rewards.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.panel('journey');
  },
};
