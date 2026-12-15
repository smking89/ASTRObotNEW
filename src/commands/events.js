import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('events')
    .setDescription('Server events: join events, view schedules and configure or start custom events.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    await ctx.panel('events');
  },
};
