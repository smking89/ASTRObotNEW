import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { automationRule } from '../services/ucord-automations.js';
import { ValidationError } from '../core/errors.js';

/** Staff panel controls for one automation rule. */
export default {
  id: 'automations',
  access: 'admin',
  async execute(ctx) {
    const [action, ruleId] = ctx.args;

    if (!action || action === 'open') return ctx.panel('automations');
    if (action === 'back') return ctx.panel('server');

    const rule = automationRule(ruleId);
    if (!rule) throw new ValidationError('That automation no longer exists.');

    if (action === 'toggle') {
      const settings = getGuildSettings(ctx.guildId);
      const entry = settings.ucord?.automations?.[rule.id] ?? {};
      const current = entry.enabled ?? rule.enabled;
      const next = !current;
      patchGuildSetting(ctx.guildId, `ucord.automations.${rule.id}.enabled`, next, { actorId: ctx.userId });

      const channel = entry.channelId ?? settings.channels?.[rule.fallbackChannel] ?? null;
      const hint = next && !channel ? ' Pick a channel before the first alert.' : '';
      return ctx.panel('automations', { notice: `${rule.label} is now ${next ? 'on' : 'off'}.${hint}` });
    }

    if (action === 'channel') {
      return ctx.panel('automations', { rule: rule.id });
    }

    if (action === 'channelsave') {
      const id = String(ctx.values?.[0] ?? '');
      if (!/^\d{17,20}$/.test(id)) throw new ValidationError('Pick a channel from the dropdown.');
      const channel = await ctx.guild.channels.fetch(id).catch(() => null);
      if (!channel) throw new ValidationError('That channel no longer exists.');

      patchGuildSetting(ctx.guildId, `ucord.automations.${rule.id}.channelId`, id, { actorId: ctx.userId });
      return ctx.panel('automations', { notice: `${rule.label} now posts in <#${id}>.` });
    }

    if (action === 'clear') {
      patchGuildSetting(ctx.guildId, `ucord.automations.${rule.id}.channelId`, null, { actorId: ctx.userId });
      return ctx.panel('automations', { notice: `${rule.label} uses the default channel again.` });
    }

    return ctx.panel('automations');
  },
};
