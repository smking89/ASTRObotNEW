import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { automationConfig, automationRule, automationTestEmbed } from '../services/ucord-automations.js';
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

    if (action === 'layer') {
      if (!rule.layers) throw new ValidationError('That rule has one streak scope.');
      const current = automationConfig(getGuildSettings(ctx.guildId))[rule.id].layer;
      const next = current === 'wipe' ? 'lifetime' : 'wipe';
      patchGuildSetting(ctx.guildId, `ucord.automations.${rule.id}.layer`, next, { actorId: ctx.userId });
      return ctx.panel('automations', {
        notice: `${rule.label} now counts the ${next === 'wipe' ? 'current wipe' : 'lifetime'} streak.`,
      });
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

    if (action === 'test') {
      const config = automationConfig(getGuildSettings(ctx.guildId))[rule.id];
      if (!config?.channel) {
        throw new ValidationError(`Pick a channel for ${rule.label} first. A rule with no channel cannot post.`);
      }
      const channel = await ctx.client?.channels?.fetch?.(String(config.channel)).catch(() => null);
      if (!channel?.send) throw new ValidationError('I cannot post in that channel. Pick another one.');

      // A test sends one embed and writes nothing: no event row, no dedupe
      // row and no cooldown stamp. A later real event still fires once.
      await channel.send({ embeds: [automationTestEmbed(rule.id)], allowedMentions: { parse: [] } });
      return ctx.panel('automations', { notice: `Test alert sent to <#${config.channel}>.` });
    }

    return ctx.panel('automations');
  },
};
