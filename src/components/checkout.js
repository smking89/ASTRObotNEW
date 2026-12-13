import { MessageFlags } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { issueLicense } from '../db/repositories/licenses.js';
import { startProTrial, trialForGuild } from '../services/plan-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { customId, modal } from '../ui/components.js';
import { parseUserId } from '../utils/parse.js';
import { relativeTimestamp } from '../utils/format.js';

/** Checkout buttons: the one-time Pro trial and a licence key for staff. */
export default {
  id: 'checkout',
  access: 'admin',
  async execute(ctx) {
    const [action] = ctx.args;

    if (action === 'trial') {
      if (trialForGuild(ctx.guildId)) {
        throw new ValidationError('This server has already used its 14-day Pro trial.');
      }
      const plan = startProTrial({ guildId: ctx.guildId, actorId: ctx.userId });
      return ctx.panel('checkout', {
        notice: `🎁 Pro trial started. This server has every Pro feature until ${relativeTimestamp(plan.expiresAt, 'f')}.`,
      });
    }

    if (action === 'issue') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('checkout', 'issue'),
            title: 'Give a licence',
            fields: [
              { id: 'user', label: 'Buyer (@mention or ID)', required: true, maxLength: 40 },
              { id: 'plan', label: 'Plan (pro or max)', value: 'pro', required: true, maxLength: 4 },
              { id: 'days', label: 'Days (0 = lifetime)', value: '30', required: true, maxLength: 4 },
            ],
          }),
        );
      }

      const userId = parseUserId(ctx.option('user'));
      const plan = String(ctx.option('plan') ?? 'pro').trim().toLowerCase() === 'max' ? 'max' : 'pro';
      const days = Math.max(0, Math.min(3650, Math.trunc(Number(ctx.option('days')) || 0)));
      const license = issueLicense({
        ownerId: userId,
        tier: plan,
        expiresAt: days > 0 ? Date.now() + days * 86_400_000 : null,
        serverLimit: plan === 'max' ? 5 : 1,
      });

      return ctx.reply({
        embeds: [
          buildEmbed({
            title: 'Licence issued',
            color: COLORS.success,
            description: `Give this key to <@${userId}> and add their plan role by hand.\n\n\`${license.key}\`\n\nThey run \`/license activate ${license.key}\`, then \`/plan\` in the server they own.`,
            fields: [
              { name: 'Plan', value: plan.toUpperCase(), inline: true },
              { name: 'Length', value: days > 0 ? `${days} days` : 'Lifetime', inline: true },
              { name: 'Seats', value: String(plan === 'max' ? 5 : 1), inline: true },
            ],
          }),
        ],
        flags: MessageFlags.Ephemeral,
      });
    }

    return ctx.panel('checkout');
  },
};
