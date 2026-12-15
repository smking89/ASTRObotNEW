import { COLORS } from '../config/constants.js';
import { runtime } from '../core/runtime.js';
import { acceptTeamSummonRequest, declineTeamSummonRequest } from '../services/action-engine.js';
import { ValidationError } from '../core/errors.js';

/** Pending Summons panel: accept, decline and page through every pending request. */
export default {
  id: 'summons',
  access: 'player',
  async execute(ctx) {
    const [action, arg, pageArg] = ctx.args ?? [];
    const page = Math.max(1, Math.trunc(Number(pageArg) || 1));
    const connection = runtime.rconManager?.connectionFor?.(ctx.guildId) ?? null;

    if (action === 'page') return ctx.panel('summons', { page: Math.max(1, Math.trunc(Number(arg) || 1)) });

    if (action === 'accept') {
      if (!arg) throw new ValidationError('That summon request is missing.');
      await ctx.deferUpdate();
      const result = await acceptTeamSummonRequest({
        guildId: ctx.guildId,
        requestId: arg,
        userId: ctx.userId,
        connection,
        client: ctx.client,
        now: Date.now(),
      });
      return ctx.panel('summons', {
        page,
        notice: `${result.ok ? '✅' : '⚠️'} ${result.message}`,
      });
    }

    if (action === 'decline') {
      if (!arg) throw new ValidationError('That summon request is missing.');
      const result = declineTeamSummonRequest({
        guildId: ctx.guildId,
        requestId: arg,
        userId: ctx.userId,
      });
      return ctx.panel('summons', {
        page,
        notice: result.ok ? '❌ Summon declined.' : `⚠️ ${result.message}`,
      });
    }

    return ctx.panel('summons', { page });
  },
};
