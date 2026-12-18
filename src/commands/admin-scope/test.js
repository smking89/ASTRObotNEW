import { MessageFlags } from 'discord.js';
import { COLORS } from '../../config/constants.js';
import { runtime } from '../../core/runtime.js';
import { buildEmbed } from '../../ui/embeds.js';
import { assertAdminScopeOwner, testAdminScopeAlert } from '../../services/admin-scope.js';

/** /admin-scope test: sends a simulated alert to the log channel and Owner DM. */
export default {
  name: 'test',
  description: 'Send a simulated Admin Scope alert to the log channel and owner DM.',
  async execute(ctx) {
    await assertAdminScopeOwner(ctx);
    await ctx.defer({ ephemeral: true });
    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    const result = await testAdminScopeAlert({
      guildId: ctx.guildId,
      client: ctx.client ?? null,
      ownerId: ctx.guild?.ownerId ?? ctx.member?.guild?.ownerId ?? null,
      connection,
    });
    const lines = [
      `Simulated case: **${result.caseId}**`,
      `Log channel: ${result.logChannelSent ? 'sent' : `FAILED — ${result.logSendError ?? 'not sent'}`}`,
      `Owner DM: ${result.dm?.sent ? 'sent' : result.dm?.attempted ? `FAILED — ${result.dm.error ?? 'DM failed'}` : 'not attempted'}`,
    ];
    if (result.mentionOwner && result.ownerId) {
      lines.push(`The owner could not be reached by DM. The log channel embed mentions <@${result.ownerId}>.`);
    }
    if (!result.logChannelSent && result.dm?.sent) {
      lines.push('Set a log channel in `/admin-scope panel` so violation alerts can be posted.');
    }
    await ctx.reply({
      embeds: [
        buildEmbed({
          title: result.logChannelSent && result.dm?.sent ? 'Admin Scope test passed' : 'Admin Scope test finished with warnings',
          description: lines.join('\n'),
          color: result.logChannelSent && result.dm?.sent ? COLORS.success : COLORS.warning,
          footer: 'AstroBot · Admin Scope',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
