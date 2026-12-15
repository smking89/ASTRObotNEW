import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { listRaidHistory, worldEventCounts } from '../db/repositories/ucord-intel.js';
import { automationSentCounts } from '../db/repositories/ucord-automations.js';
import {
  automationChannelLabel,
  automationChannelState,
  automationConfig,
  automationRule,
  UCORD_AUTOMATION_RULES,
} from '../services/ucord-automations.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, channelSelect, customId, navRow, row } from '../ui/components.js';
import { formatNumber, truncate } from '../utils/format.js';
import { isStatsChannel } from '../services/stats-channels.js';

/** Staff controls for the UCORD automation rules that follow confirmed events. */
export default {
  id: 'automations',
  async render({ ctx, params }) {
    const settings = getGuildSettings(ctx.guildId);
    const config = automationConfig(settings);
    const selected = params.rule ? automationRule(params.rule) : null;

    const sent = automationSentCounts(ctx.guildId);

    // Last resort: a channel with a known name. The guild may have no channel
    // id in its settings, and a rule must still find a real channel.
    const nameChannel = (rule) => {
      const cache = ctx.guild?.channels?.cache;
      if (!cache?.find) return null;
      for (const pattern of rule.channelNames ?? []) {
        const found = cache.find(
          (channel) => channel?.isTextBased?.() && !isStatsChannel(channel) && pattern.test(String(channel.name ?? '')),
        );
        if (found) return found;
      }
      return null;
    };

    // One line per rule, without the long help text: five rules plus help
    // overflow the 1024 character field and hide the last rules.
    const ruleLines = UCORD_AUTOMATION_RULES.map((rule) => {
      const state = config[rule.id];
      const auto = state.channel ? null : nameChannel(rule);
      const channel = automationChannelLabel(rule, state, { auto });
      const scope = state.layer ? ` · ${state.layer} streak` : '';
      const milestones = state.milestones ? ` · ${state.milestones.join('/')}` : '';
      const count = sent[rule.id]?.sent ? ` · sent ${formatNumber(sent[rule.id].sent)}` : '';
      return `**${rule.label}** · ${state.enabled ? '🟢 on' : '⚪ off'} · ${channel}${scope}${milestones}${count}`;
    });

    // Two different problems: a rule that cannot post at all, and a rule that
    // will look for a channel by name because no id is set.
    const channelProblem = (rule) => automationChannelState(rule, config[rule.id], { auto: nameChannel(rule) });
    const silent = UCORD_AUTOMATION_RULES.filter((rule) => config[rule.id].enabled && channelProblem(rule) === 'silent');
    const byName = UCORD_AUTOMATION_RULES.filter((rule) => config[rule.id].enabled && channelProblem(rule) === 'name');
    const channelChecks = [
      silent.length
        ? `⚠ ${silent.map((rule) => `**${rule.label}**`).join(', ')} ${silent.length === 1 ? 'is' : 'are'} on but cannot post. Pick a channel.`
        : null,
      byName.length
        ? `${byName.map((rule) => `**${rule.label}**`).join(', ')} ${byName.length === 1 ? 'has' : 'have'} no channel set and will look for a channel by name. Pick one to be sure.`
        : null,
    ].filter(Boolean);

    const raids = listRaidHistory(ctx.guildId, 3);
    const raidText = raids.length
      ? raids
          .map((entry) => {
            const damage = entry.damage != null ? `${formatNumber(entry.damage)} damage` : 'Damage line';
            return `• ${damage}${entry.structure ? ` · ${truncate(entry.structure, 40)}` : ''} · <t:${Math.floor(entry.occurred_at / 1000)}:R>`;
          })
          .join('\n')
      : 'No confirmed raid damage yet.';

    const world = worldEventCounts(ctx.guildId);
    const worldText = world.total
      ? world.subjects
          .slice(0, 5)
          .map((row) => `${truncate(row.subject, 40)}: **${formatNumber(row.count)}**`)
          .join(' · ')
      : 'No confirmed world events yet.';

    const fields = [
      ...(channelChecks.length ? [{ name: 'Channel checks', value: channelChecks.join('\n') }] : []),
      { name: 'Rules', value: truncate(ruleLines.join('\n\n'), 1024) },
      { name: 'Confirmed RCON sources only', value: 'Every alert needs a confirmed console line or a real connection state change. Raid alerts show damage, structure and grid only when the console prints them. "Owner offline" is an inferred risk note, not a confirmed outcome. RF alarm lines are not parsed by this build, so only damage lines trigger an alert. A rule never sends an RCON command.' },
      { name: 'Raid history', value: truncate(raidText, 1024), inline: true },
      { name: 'World event counts', value: truncate(worldText, 1024), inline: true },
    ];

    if (selected) {
      fields.push({
        name: `Editing ${selected.label}`,
        value: `${selected.help}\nChoose a channel below, or use **Use default channel**. Player count and queue channels are view only and cannot receive alerts.`,
      });
    }

    const embed = buildEmbed({
      title: '🔔 Automations & Alerts',
      color: COLORS.brand,
      description:
        params.notice ??
        'Turn each verified alert on or off, pick its channel, and send a test. Rapid raid damage is capped at one alert per server every 5 minutes, and every event fires once.',
      fields,
      footer: 'Confirmed events only · no invented positions or counts',
    });

    const toggleRow = row(
      ...UCORD_AUTOMATION_RULES.map((rule) =>
        button({
          id: customId('automations', 'toggle', rule.id),
          label: `${config[rule.id].enabled ? 'Turn off' : 'Turn on'} ${rule.short}`,
          style: config[rule.id].enabled ? ButtonStyle.Secondary : ButtonStyle.Success,
        }),
      ),
    );

    const channelRow = row(
      ...UCORD_AUTOMATION_RULES.map((rule) =>
        button({
          id: customId('automations', 'channel', rule.id),
          label: `${rule.short} channel`,
          style: ButtonStyle.Primary,
        }),
      ),
    );

    const testRow = row(
      ...UCORD_AUTOMATION_RULES.map((rule) =>
        button({
          id: customId('automations', 'test', rule.id),
          label: `Test ${rule.short}`,
          style: ButtonStyle.Secondary,
        }),
      ),
    );

    const extra = selected
      ? [
          ...(selected.layers
            ? [
                button({
                  id: customId('automations', 'layer', selected.id),
                  label:
                    config[selected.id].layer === 'wipe' ? 'Count lifetime instead' : 'Count this wipe instead',
                  style: ButtonStyle.Secondary,
                }),
              ]
            : []),
          ...(selected.milestones
            ? [
                button({
                  id: customId('automations', 'milestones', selected.id),
                  label: 'Milestones',
                  style: ButtonStyle.Secondary,
                }),
              ]
            : []),
          button({
            id: customId('automations', 'clear', selected.id),
            label: 'Use default channel',
            style: ButtonStyle.Secondary,
          }),
        ]
      : [];

    // A select menu must be alone in its row, and a message holds at most five
    // rows. The rule buttons move to the navigation row, which leaves Refresh
    // out: its three buttons plus Back and Close fit the five button limit.
    const controls = [toggleRow, channelRow, testRow];
    if (selected) {
      controls.push(
        row(
          channelSelect({
            id: customId('automations', 'channelsave', selected.id),
            placeholder: `Channel for ${selected.label}`,
          }),
        ),
      );
      controls.push(navRow({ backPanel: 'server', showRefresh: false, extra }));
    } else {
      controls.push(navRow({ backPanel: 'server' }));
    }

    return { embeds: [embed], components: controls };
  },
};
