import { MessageFlags } from 'discord.js';
import { registry } from '../../core/registry.js';
import { deployCommands } from '../../services/command-deploy.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';

/** Forces a redeploy of the command tree for the current guild. */
export default {
  name: 'deploy',
  description: 'Redeploy the bot commands now.',
  access: 'developer',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    try {
      const result = await deployCommands({
        client: ctx.client,
        payloads: registry.payloads,
        guildId: ctx.guildId,
        force: true,
      });
      const detail = result.changes?.length
        ? ` Changed: ${result.changes.slice(0, 5).map((change) => `/${change.name} (${change.fields.join(', ')})`).join(', ')}.`
        : '';
      await ctx.edit({
        embeds: [
          buildEmbed({
            title: 'Commands deployed',
            color: COLORS.success,
            description: `${result.count} commands are live.${detail}`,
            footer: `Deployed to ${ctx.guild?.name ?? 'this server'}`,
          }),
        ],
      });
    } catch (error) {
      await ctx.edit({
        embeds: [
          buildEmbed({
            title: 'Deploy failed',
            color: COLORS.danger,
            description: error.message,
            footer: 'Check the bot log for the full error',
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};
