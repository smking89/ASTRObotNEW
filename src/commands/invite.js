import { SlashCommandBuilder } from 'discord.js';
import { invitePayload } from '../config/invite.js';

/** /invite — the link that adds the bot to another server. */
export default {
  data: new SlashCommandBuilder()
    .setName('invite')
    .setDescription('Get the link that adds AstroBot to a server.')
    .setDMPermission(false),
  access: 'player',
  async execute(ctx) {
    const payload = invitePayload();
    if (!payload.components.length) {
      return ctx.reply({ embeds: payload.embeds, content: 'Set DISCORD_CLIENT_ID to build the invite link.' }, { ephemeral: true });
    }
    return ctx.reply(payload);
  },
};
