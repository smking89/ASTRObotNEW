import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { featuresPayload } from '../services/panel-deploy.js';
import { commandIdsFor } from '../services/command-links.js';

/** Player-facing catalogue of every AstroBot system. */
export default {
  data: new SlashCommandBuilder()
    .setName('features')
    .setDescription('List every AstroBot feature in one place.')
    .setDMPermission(false),
  access: 'player',
  defer: 'ephemeral',
  async execute(ctx) {
    // With live command ids the command names are clickable.
    const ids = await commandIdsFor(ctx.guildId);
    return ctx.reply({ ...featuresPayload(ids), flags: MessageFlags.Ephemeral });
  },
};
