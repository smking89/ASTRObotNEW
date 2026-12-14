import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('vip-store')
    .setDescription('Set VIP kit prices, images, contents and the role each kit gives.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    await ctx.panel('vip-store-admin');
  },
};
