import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('player-panel')
    .setDescription('Open the player panel: raid alerts, home, teleports and kits.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.panel('player-panel');
  },
};
