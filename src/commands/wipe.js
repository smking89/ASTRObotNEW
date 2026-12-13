import { SlashCommandBuilder } from 'discord.js';

/**
 * /wipe — opens the wipe schedule.
 *
 * The panel sets the next wipe, the countdown stages, the Discord channel and
 * the in-game warnings. `/server wipe` opens the same panel.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('wipe')
    .setDescription('Open the wipe schedule: countdowns in Discord and in game.')
    .setDMPermission(false),
  access: 'admin',
  async execute(ctx) {
    await ctx.panel('wipe');
  },
};
