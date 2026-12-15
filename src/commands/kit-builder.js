import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('kit-builder')
    .setDescription('Build a Rust kit visually with a live card, WebRCON deploy, emote binds and Marketplace.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    await ctx.panel('kit-builder');
  },
};
