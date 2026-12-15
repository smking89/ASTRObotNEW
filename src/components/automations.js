import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import {
  automationConfig,
  automationRule,
  automationTestEmbed,
  normalizeMilestones,
  resolveAutomationChannel,
} from '../services/ucord-automations.js';
import { customId, modal } from '../ui/components.js';
import { ValidationError } from '../core/errors.js';
import { isStatsChannel } from '../services/stats-channels.js';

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

    if (action === 'milestones') {
      if (!rule.milestones) throw new ValidationError('That rule has fixed milestones.');
      const current = automationConfig(getGuildSettings(ctx.guildId))[rule.id].milestones;

      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('automations', 'milestones', rule.id),
            title: 'Killstreak milestones',
            fields: [
              {
                id: 'list',
                label: 'Kill counts, comma separated (1-100)',
                value: current.join(', '),
                required: true,
                maxLength: 60,
              },
            ],
          }),
        );
      }

      const list = normalizeMilestones(String(ctx.option('list') ?? '').split(/[,\s]+/));
      patchGuildSetting(ctx.guildId, `ucord.automations.${rule.id}.milestones`, list, { actorId: ctx.userId });
      return ctx.panel('automations', { notice: `${rule.label} now posts at ${list.join(', ')} kills.` });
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
      if (isStatsChannel(channel)) {
        throw new ValidationError('Player count and queue channels are view only. Pick a different alert channel.');
      }

      patchGuildSetting(ctx.guildId, `ucord.automations.${rule.id}.channelId`, id, { actorId: ctx.userId });
      return ctx.panel('automations', { notice: `${rule.label} now posts in <#${id}>.` });
    }

    if (action === 'clear') {
      patchGuildSetting(ctx.guildId, `ucord.automations.${rule.id}.channelId`, null, { actorId: ctx.userId });
      return ctx.panel('automations', { notice: `${rule.label} uses the default channel again.` });
    }

    if (action === 'test') {
      const resolved = await resolveAutomationChannel({ client: ctx.client, guildId: ctx.guildId, ruleId: rule.id });
      if (!resolved.channel) {
        throw new ValidationError(`Pick a channel for ${rule.label} first. A rule with no channel cannot post.`);
      }
      if (isStatsChannel(resolved.channel)) {
        throw new ValidationError('Player count and queue channels are view only. Pick a different alert channel.');
      }

      // A test sends one embed and writes nothing: no event row, no dedupe
      // row, no cooldown stamp and no sent count. A real event still fires once.
      await resolved.channel.send({ embeds: [automationTestEmbed(rule.id)], allowedMentions: { parse: [] } });
      return ctx.panel('automations', { notice: `Test alert sent to <#${resolved.id}>.` });
    }

    return ctx.panel('automations');
  },
};
