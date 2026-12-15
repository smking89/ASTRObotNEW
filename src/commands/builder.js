import { SlashCommandBuilder } from 'discord.js';

/** /builder opens the interactive five-row killfeed template builder. */
export default {
  data: new SlashCommandBuilder()
    .setName('builder')
    .setDescription('Open the interactive killfeed and message template builder.')
    .setDMPermission(false),
  access: 'restricted',
  async execute(ctx) {
    return ctx.panel('builder');
  },
};
