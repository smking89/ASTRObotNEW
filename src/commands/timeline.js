import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('timeline')
    .setDescription('The server archive: past wipes, winning clans, jackpots and big events.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    return ctx.panel('timeline');
  },
};
