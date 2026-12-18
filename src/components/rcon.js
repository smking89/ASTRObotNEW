import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { runRconBatch, takePendingBatch } from '../services/rcon-batch.js';
import { interceptRconAdminScope } from '../services/admin-scope.js';

/** Buttons on the /rcon confirmation card. */
export default {
  id: 'rcon',
  access: 'admin',
  async execute(ctx) {
    const [action, token] = ctx.args;

    if (action === 'cancel') {
      await ctx.update({
        embeds: [buildEmbed({ title: 'Batch cancelled', description: 'No commands were sent.', color: COLORS.info })],
        components: [],
      });
      return;
    }

    if (action !== 'confirm') throw new ValidationError('Unknown button.');

    const connection = runtime.rconManager?.connectionFor(ctx.guildId) ?? null;
    if (!connection?.connected) throw new ValidationError('The Rust server is not connected right now.');

    const batch = takePendingBatch({ guildId: ctx.guildId, userId: ctx.userId, token });
    const scope = await interceptRconAdminScope({
      guildId: ctx.guildId,
      connection,
      commands: batch.commands,
      actorId: ctx.userId,
      actorMember: ctx.member,
      actorGrants: ctx.grants,
      guild: ctx.guild,
      client: ctx.client,
    });
    if (scope?.blocked) {
      const kind = scope.violation?.violationType === 'kit' ? 'kit' : 'item';
      const target = scope.violation?.kitName ?? scope.violation?.itemShortname ?? 'restricted';
      await ctx.update({
        embeds: [
          buildEmbed({
            title: 'Admin Scope blocked batch',
            description: `Unauthorized restricted ${kind} (${target}). Case ${scope.caseId}. No commands were sent.`,
            color: COLORS.warning,
          }),
        ],
        components: [],
      });
      return;
    }

    await ctx.deferUpdate();
    const body = await runRconBatch({ guildId: ctx.guildId, connection, commands: batch.commands });
    await ctx.edit({ ...body, components: [] });
  },
};
