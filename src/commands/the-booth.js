import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('the-booth')
    .setDescription('The Booth game: pick the booths, loot kits and rules, or start a round. Staff only.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    await ctx.panel('the-booth');
  },
};
