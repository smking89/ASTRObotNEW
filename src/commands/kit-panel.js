import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('kit-panel')
    .setDescription('Manage kits: build, price, role, trigger, cooldowns and card style.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    await ctx.panel('kit-panel');
  },
};
