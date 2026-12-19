import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('passport')
    .setDescription('Open your Astro Journey Event Passport: season identity, stamps and mission pages.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.panel('passport');
  },
};
