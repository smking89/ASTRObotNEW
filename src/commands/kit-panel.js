import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('kit-panel')
    .setDescription('Pick kits from the game, set prices and roles. No commands or ids.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    await ctx.panel('kit-panel');
  },
};
