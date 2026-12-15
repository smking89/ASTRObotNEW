import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('kit-builder')
    .setDescription('Build a Rust kit visually with a live card, WebRCON deploy, emote binds and Marketplace.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    // The live card render can take over 3 seconds. Acknowledge first so Discord
    // does not reject the reply with "Unknown interaction".
    await ctx.defer({ ephemeral: true });
    await ctx.panel('kit-builder');
  },
};
