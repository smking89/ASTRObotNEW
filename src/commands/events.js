import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('events')
    .setDescription('Server events: join Node Pyramid, Bridge Building, Gun Game, Docked Cargo and The Booth.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    await ctx.panel('events');
  },
};
