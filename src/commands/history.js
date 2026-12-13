import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('history')
    .setDescription('Your trophy case: wins, podiums and milestones from the last year.')
    .setDMPermission(false)
    .addUserOption((option) => option.setName('user').setDescription('Player to look up (default: you)')),
  access: 'player',
  async execute(ctx) {
    const target = ctx.userOption('user');
    return ctx.panel('history', { userId: target?.id ?? ctx.userId });
  },
};
