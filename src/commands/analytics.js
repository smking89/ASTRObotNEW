import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('analytics')
    .setDescription('Server intelligence: population, retention, features and economy. Owner only.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    // The panel repeats the check; this keeps the reply ephemeral and stops a
    // player from even seeing an empty card.
    return ctx.panel('analytics');
  },
};
