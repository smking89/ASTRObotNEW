import { SlashCommandBuilder } from 'discord.js';

/** /zonehud opens the Custom Zone HUDs editor and zone assignment panel. */
export default {
  data: new SlashCommandBuilder()
    .setName('zonehud')
    .setDescription('Admin: design Custom Zone HUD messages and assign them to existing zones.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    await ctx.panel('zonehud');
  },
};
