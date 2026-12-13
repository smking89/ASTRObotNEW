import { MessageFlags } from 'discord.js';
import { registry } from '../../core/registry.js';
import { deployCommands } from '../../services/command-deploy.js';
import { listDeployHistory } from '../../db/repositories/command-deploy-history.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { truncate } from '../../utils/format.js';

/** Forces a redeploy of the command tree for the current guild. */
export default {
  name: 'deploy',
  description: 'Redeploy the bot commands now, or show the deploy history.',
  access: 'developer',
  configure(sub) {
    sub.addBooleanOption((option) =>
      option.setName('history').setDescription('Show recent deploys instead of deploying now.'),
    );
  },
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });

    if (ctx.option('history')) {
      // Guild deploys and global deploys both belong here: a CLI run without a
      // dev guild writes the `global` scope, and it must not be invisible.
      const rows = [
        ...listDeployHistory(`guild:${ctx.guildId}`, 10),
        ...listDeployHistory('global', 5),
      ].sort((a, b) => Number(b.created_at) - Number(a.created_at));
      const lines = rows.slice(0, 12).map((row) => {
        const changed = row.changes?.length
          ? ` · changed: ${row.changes.map((change) => `/${change.name} (${change.fields.join(', ')})`).join(', ')}`
          : '';
        const actor = row.actor_id ? `<@${row.actor_id}>` : 'unknown';
        const scope = row.scope === 'global' ? 'global' : 'this server';
        return `<t:${Math.floor(Number(row.created_at) / 1000)}:R> · ${scope} · ${row.source} · ${actor} · ${row.command_count} command(s)${changed}`;
      });

      await ctx.edit({
        embeds: [
          buildEmbed({
            title: 'Deploy history',
            color: COLORS.info,
            description: lines.length > 0 ? lines.join('\n\n') : 'No deploys recorded for this server yet.',
            footer: 'Newest first · old rows follow RETENTION_DAYS',
          }),
        ],
      });
      return;
    }

    try {
      const result = await deployCommands({
        client: ctx.client,
        payloads: registry.payloads,
        guildId: ctx.guildId,
        force: true,
        actorId: ctx.userId,
        source: 'command',
      });
      // Show every changed command. The embed cap only applies to huge trees.
      const detail = result.changes?.length
        ? ` Changed: ${result.changes.map((change) => `/${change.name} (${change.fields.join(', ')})`).join(', ')}.`
        : '';
      await ctx.edit({
        embeds: [
          buildEmbed({
            title: 'Commands deployed',
            color: COLORS.success,
            description: truncate(`${result.count} commands are live.${detail}`, 4000),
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
