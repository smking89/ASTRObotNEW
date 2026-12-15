import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('mod-panel')
    .setDescription('Open the Staff Panel: moderation, staff tools, wipes and status.')
    .setDMPermission(false),
  access: 'staff',
  async execute(ctx) {
    await ctx.panel('staff-hub');
  },
};
