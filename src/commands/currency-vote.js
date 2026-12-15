import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('currency-vote')
    .setDescription('Vote on removing minted currency from this server.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    await ctx.panel('currency-vote');
  },
};
