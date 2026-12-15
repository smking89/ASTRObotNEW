import { MessageFlags, TextInputStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { ValidationError } from '../core/errors.js';
import { runtime } from '../core/runtime.js';
import { customId, modal } from '../ui/components.js';
import { buildEmbed } from '../ui/embeds.js';
import {
  claimRaidKit,
  listTrustedIds,
  linkRfAlert,
  setBaseRadar,
  setTrustedPlayers,
  togglePanic,
} from '../services/raid-alert-service.js';

function notice(ctx, message, color = COLORS.success) {
  return ctx.reply({
    embeds: [buildEmbed({ description: message, color })],
    flags: MessageFlags.Ephemeral,
  });
}

/** /player-panel raid alert buttons and the Base Trust modal. */
export default {
  id: 'raid',
  access: 'player',
  async execute(ctx) {
    const [action] = ctx.args;
    const connection = runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null;

    if (action === 'rf') {
      const result = linkRfAlert({ guildId: ctx.guildId, userId: ctx.userId });
      return notice(ctx, result.message, COLORS.success);
    }

    if (action === 'kit') {
      await ctx.deferUpdate();
      try {
        const result = await claimRaidKit({ guildId: ctx.guildId, userId: ctx.userId, connection });
        return ctx.panel('player-actions', { notice: result.message });
      } catch (error) {
        return ctx.panel('player-actions', { notice: `Warning: ${error.message}` });
      }
    }

    if (action === 'radar') {
      await ctx.deferUpdate();
      try {
        const result = await setBaseRadar({ guildId: ctx.guildId, userId: ctx.userId, connection });
        return ctx.panel('player-actions', { notice: result.message });
      } catch (error) {
        return ctx.panel('player-actions', { notice: `Warning: ${error.message}` });
      }
    }

    if (action === 'panic') {
      const result = togglePanic({ guildId: ctx.guildId, userId: ctx.userId });
      return notice(ctx, result.message, result.enabled ? COLORS.success : COLORS.neutral);
    }

    if (action === 'trust') {
      if (!ctx.isModal) {
        const trusted = listTrustedIds(ctx.guildId, ctx.userId);
        return ctx.modal(
          modal({
            id: customId('raid', 'trust-save'),
            title: 'Manage Base Trust',
            fields: [
              {
                id: 'trusted',
                label: 'Trusted Discord IDs or mentions (blank clears)',
                placeholder: 'Example: 123456789012345678 @teammate',
                style: TextInputStyle.Paragraph,
                required: false,
                maxLength: 1000,
                value: trusted.map((id) => `<@${id}>`).join(' '),
              },
            ],
          }),
        );
      }
      const ids = setTrustedPlayers({
        guildId: ctx.guildId,
        userId: ctx.userId,
        userIds: ctx.option('trusted') ?? '',
      });
      return notice(
        ctx,
        ids.length > 0
          ? `Base trust saved. ${ids.length} trusted player(s) will not trigger your radar: ${ids.map((id) => `<@${id}>`).join(', ')}`
          : 'Base trust cleared. Only you and linked team members are ignored by the radar.',
        COLORS.success,
      );
    }

    if (action === 'trust-save') {
      const ids = setTrustedPlayers({
        guildId: ctx.guildId,
        userId: ctx.userId,
        userIds: ctx.option('trusted') ?? '',
      });
      return notice(
        ctx,
        ids.length > 0
          ? `Base trust saved: ${ids.map((id) => `<@${id}>`).join(', ')}`
          : 'Base trust cleared.',
        COLORS.success,
      );
    }

    throw new ValidationError('That raid alert button is not known.');
  },
};
