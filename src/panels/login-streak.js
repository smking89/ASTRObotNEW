import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { listBadges } from '../services/badge-service.js';
import { loginStreakConfig } from '../services/login-streak-service.js';
import { countPendingLoginStreakRewards, countStuckLoginStreakRewards } from '../db/repositories/login-streak.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, roleSelect, row, stringSelect } from '../ui/components.js';
import { formatNumber, truncate } from '../utils/format.js';
import { icon } from '../ui/icons.js';

const describeReward = (entry) =>
  [
    entry.amount > 0 ? `${formatNumber(entry.amount)} ${entry.currency || 'coins'}` : null,
    entry.kit ? `kit ${entry.kit}` : null,
    entry.roleId ? 'role' : null,
    entry.badgeId ? 'badge' : null,
  ]
    .filter(Boolean)
    .join(' · ') || 'nothing set';

/** Staff panel: the login streak that counts real time on the server. */
export default {
  id: 'login-streak',
  async render({ ctx, params }) {
    const settings = getGuildSettings(ctx.guildId);
    const config = loginStreakConfig(settings);
    const pendingGrants = countPendingLoginStreakRewards(ctx.guildId);
    const stuckGrants = countStuckLoginStreakRewards(ctx.guildId);
    // One screen cannot hold four select menus and a button row: a select menu
    // takes a full row. The role and badge pickers live on the second screen.
    const tab = params.tab === 'extras' ? 'extras' : 'main';
    const days = Number(params.days) || config.milestones[0]?.days || 7;
    const milestone = config.milestones.find((entry) => entry.days === days) ?? config.milestones[0];
    const badges = listBadges(ctx.guildId);
    const currency = settings.economy?.currency || 'coins';
    const extra = Array.isArray(settings.shop?.currencies) ? settings.shop.currencies : [];
    const currencies = [...new Set([currency, ...extra].filter(Boolean))];

    const embed = buildEmbed({
      title: `${icon('clock')} Login streak`,
      color: COLORS.brand,
      description:
        params.notice ??
        'A day counts when a linked player spends the set time on a connected server. The streak grows on consecutive days and resets after a missed day. Each milestone pays once per run.',
      fields: [
        { name: 'Status', value: config.enabled ? '🟢 Running' : '🔴 Turned off', inline: true },
        { name: 'Time per day', value: `${config.minutesPerDay} min`, inline: true },
        { name: 'Milestones', value: config.milestones.map((entry) => entry.days).join(' · '), inline: true },
        {
          name: 'Failed grants',
          value: pendingGrants
            ? `${pendingGrants} reward(s) wait for a retry${stuckGrants ? ` · ${stuckGrants} stopped after 5 tries` : ''}`
            : 'None — every reward was paid',
          inline: true,
        },
        {
          name: 'Rewards',
          value: truncate(
            config.milestones.map((entry) => `**${entry.days} days** · ${describeReward(entry)}`).join('\n'),
            1024,
          ),
        },
        {
          name: `Editing ${milestone?.days ?? 7} days`,
          value: `${describeReward(milestone ?? {})}${milestone?.roleId ? ` · <@&${milestone.roleId}>` : ''}\n${
            tab === 'extras'
              ? 'Pick the currency, role and badge below.'
              : 'Use the buttons below. Open **Role & badge** for the role and badge.'
          }`,
        },
        {
          name: 'Currency note',
          value: 'This build keeps one wallet balance. The currency name is a label on the reward.',
        },
      ],
      footer: 'Minutes come from real join and leave sessions — nothing is guessed',
    });

    const daysSelect = row(
      stringSelect({
        id: customId('login-streak', 'days', tab),
        placeholder: 'Choose a milestone',
        options: config.milestones.map((entry) => ({
          label: `${entry.days} days`,
          value: String(entry.days),
          description: truncate(describeReward(entry), 100),
          default: entry.days === milestone?.days,
        })),
      }),
    );

    const controls =
      tab === 'extras'
        ? [
            daysSelect,
            row(
              stringSelect({
                id: customId('login-streak', 'currency', String(milestone?.days ?? 7)),
                placeholder: `Currency for ${milestone?.days ?? 7} days`,
                options: currencies.slice(0, 25).map((name) => ({
                  label: name,
                  value: name,
                  default: name === (milestone?.currency || currency),
                })),
              }),
            ),
            row(
              roleSelect({
                id: customId('login-streak', 'role', String(milestone?.days ?? 7)),
                placeholder: `Optional role for ${milestone?.days ?? 7} days`,
              }),
            ),
            row(
              stringSelect({
                id: customId('login-streak', 'badge', String(milestone?.days ?? 7)),
                placeholder: `Optional badge for ${milestone?.days ?? 7} days`,
                options: [
                  { label: 'No badge', value: 'none', default: !milestone?.badgeId },
                  ...badges.slice(0, 24).map((entry) => ({
                    label: truncate(entry.label, 100),
                    value: entry.id,
                    description: truncate(entry.requirement ?? 'Badge', 100),
                    default: entry.id === milestone?.badgeId,
                  })),
                ],
              }),
            ),
            navRow({
              backPanel: 'login-streak',
              extra: [
                button({ id: customId('login-streak', 'roleclear', String(milestone?.days ?? 7)), label: 'Clear role', emoji: icon('team') }),
              ],
            }),
          ]
        : [
            daysSelect,
            row(
              button({ id: customId('login-streak', 'minutes'), label: 'Time per day', emoji: icon('clock') }),
              button({ id: customId('login-streak', 'amount', String(milestone?.days ?? 7)), label: 'Amount', emoji: icon('money') }),
              button({ id: customId('login-streak', 'kit', String(milestone?.days ?? 7)), label: 'Kit', emoji: icon('kit') }),
              button({
                id: customId('login-streak', 'toggle'),
                label: config.enabled ? 'Turn off' : 'Turn on',
                emoji: icon('check'),
                style: config.enabled ? ButtonStyle.Secondary : ButtonStyle.Success,
              }),
              button({ id: customId('login-streak', 'tab', String(milestone?.days ?? 7), 'extras'), label: 'Role & badge', emoji: icon('team') }),
            ),
            navRow({
              backPanel: 'streak-admin',
              extra: [
                button({
                  id: customId('login-streak', 'retry'),
                  label: 'Retry failed grants',
                  emoji: icon('refresh'),
                  disabled: pendingGrants === 0,
                }),
              ],
            }),
          ];

    return { embeds: [embed], components: controls };
  },
};
