import { ButtonStyle } from 'discord.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { listBadges } from '../services/badge-service.js';
import { loginStreakConfig, nextDayStart } from '../services/login-streak-service.js';
import {
  countPendingLoginStreakRewards,
  countStuckLoginStreakRewards,
  listAlertableLoginStreakRewards,
} from '../db/repositories/login-streak.js';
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

/** Parts of a grant that still wait for payment. A bad row shows as empty. */
const pendingParts = (value) => {
  try {
    const list = JSON.parse(value ?? '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
};

/** "UTC+05:30", or just "UTC" when the server runs on UTC. */
const offsetLabel = (minutes) => {
  const value = Math.trunc(Number(minutes) || 0);
  if (value === 0) return 'UTC';
  const abs = Math.abs(value);
  return `UTC${value < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
};

/** "3 h 12 min". Rounds up, so a sweep still due in 20 seconds reads as 1 min. */
const untilLabel = (ms) => {
  const minutes = Math.max(0, Math.ceil(Number(ms) / 60_000));
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
};

/** The two halves of the streak panel, as tabs. Both screens show the row. */
const tabRow = (active) =>
  row(
    button({
      id: customId('openpanel-admin', 'streak-admin'),
      label: 'Daily rewards',
      emoji: icon('money'),
      style: active === 'daily' ? ButtonStyle.Primary : ButtonStyle.Secondary,
    }),
    button({
      id: customId('openpanel-admin', 'login-streak'),
      label: 'Login streak',
      emoji: icon('clock'),
      style: active === 'login' ? ButtonStyle.Primary : ButtonStyle.Secondary,
    }),
  );

/** Staff panel: the login streak that counts real time on the server. */
export default {
  id: 'login-streak',
  async render({ ctx, params }) {
    const settings = getGuildSettings(ctx.guildId);
    const config = loginStreakConfig(settings);
    const pendingGrants = countPendingLoginStreakRewards(ctx.guildId);
    const stuckGrants = countStuckLoginStreakRewards(ctx.guildId);
    // One screen cannot hold four select menus and a button row: a select menu
    // takes a full row. The role and badge pickers live on the extras screen,
    // and stuck grants get their own screen for the select and Pay now.
    const tab = params.tab === 'extras' || params.tab === 'failed' ? params.tab : 'main';
    const days = Number(params.days) || config.milestones[0]?.days || 7;
    const milestone = config.milestones.find((entry) => entry.days === days) ?? config.milestones[0];
    const badges = listBadges(ctx.guildId);
    const currency = settings.economy?.currency || 'coins';
    const extra = Array.isArray(settings.shop?.currencies) ? settings.shop.currencies : [];
    const currencies = [...new Set([currency, ...extra].filter(Boolean))];
    const nextIn = Math.max(0, nextDayStart(Date.now(), config) - Date.now());

    const stuckRows = listAlertableLoginStreakRewards(200)
      .filter((row) => row.guild_id === String(ctx.guildId) && row.attempts >= config.retryAttempts)
      .slice(0, 10);
    const stuckValue = (row) => `${row.user_id}:${row.milestone}:${row.streak_start}`;
    const selected = stuckRows.find((row) => stuckValue(row) === String(params.stuck ?? '')) ?? null;

    const embed = buildEmbed({
      title: `${icon('clock')} Login streak`,
      color: COLORS.brand,
      description:
        params.notice ??
        'A day counts when a linked player spends the set time on a connected server. The streak grows on consecutive days and resets after a missed day. Each milestone pays once per run.',
      fields: [
        { name: 'Status', value: config.enabled ? '🟢 Running' : '🔴 Turned off', inline: true },
        {
          name: 'Time per day',
          value: `${config.minutesPerDay} min · reset ${String(config.resetHour ?? 0).padStart(2, '0')}:00 ${offsetLabel(config.utcOffsetMinutes)}`,
          inline: true,
        },
        { name: 'Next day', value: `in ${untilLabel(nextIn)}`, inline: true },
        {
          name: 'Milestones',
          value: `${config.milestones.map((entry) => entry.days).join(' · ')}\nPays ${config.retryAttempts} tries, ${config.retryEveryMinutes} min apart`,
        },
        {
          name: 'Failed grants',
          value: pendingGrants
            ? `${pendingGrants} reward(s) wait for a retry${stuckGrants ? ` · ${stuckGrants} stopped after ${config.retryAttempts} tries` : ''}`
            : 'None — every reward was paid',
          inline: true,
        },
        { name: 'Reminders', value: config.remindersEnabled ? 'On — one DM the day before' : 'Off', inline: true },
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
      ],
      footer: 'Minutes come from real join and leave sessions · the day starts at the reset hour',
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

    const overviewButton = () =>
      button({
        id: customId('login-streak', 'tab', String(milestone?.days ?? 7), 'main'),
        label: 'Overview',
        emoji: icon('clock'),
      });

    const controls =
      tab === 'failed'
        ? [
            tabRow('login'),
            // Discord refuses a select with no options, so an empty list shows
            // a disabled button instead.
            ...(stuckRows.length
              ? [
                  row(
                    stringSelect({
                      id: customId('login-streak', 'stuck', String(milestone?.days ?? 7)),
                      placeholder: 'Choose a stuck grant',
                      options: stuckRows.map((row) => {
                        const name = ctx.guild?.members?.cache?.get?.(row.user_id)?.displayName ?? `<@${row.user_id}>`;
                        return {
                          label: truncate(name, 100),
                          value: stuckValue(row),
                          description: truncate(
                            `${row.milestone} days · waiting ${pendingParts(row.pending).join(', ')} · ${row.attempts} tries`,
                            100,
                          ),
                          default: stuckValue(row) === String(params.stuck ?? ''),
                        };
                      }),
                    }),
                  ),
                  row(
                    button({
                      id: customId(
                        'login-streak',
                        'paynow',
                        String(milestone?.days ?? 7),
                        ...(selected
                          ? [selected.user_id, String(selected.milestone), selected.streak_start]
                          : ['none', '0', 'none']),
                      ),
                      label: 'Pay now',
                      emoji: icon('money'),
                      style: ButtonStyle.Success,
                      disabled: !selected,
                    }),
                  ),
                ]
              : [
                  row(
                    button({
                      id: customId('login-streak', 'retry-none'),
                      label: 'Nothing is stuck',
                      emoji: icon('check'),
                      disabled: true,
                    }),
                  ),
                ]),
            navRow({
              showRefresh: false,
              extra: [
                overviewButton(),
                button({ id: customId('login-streak', 'retry'), label: 'Retry all', emoji: icon('refresh') }),
              ],
            }),
          ]
        : tab === 'extras'
          ? [
              tabRow('login'),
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
                showClose: true,
                extra: [
                  overviewButton(),
                  button({
                    id: customId('login-streak', 'roleclear', String(milestone?.days ?? 7)),
                    label: 'Clear role',
                    emoji: icon('team'),
                  }),
                ],
              }),
            ]
          : [
              tabRow('login'),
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
                button({
                  id: customId('login-streak', 'tab', String(milestone?.days ?? 7), 'extras'),
                  label: 'Role & badge',
                  emoji: icon('team'),
                }),
              ),
              navRow({
                extra: [
                  button({ id: customId('login-streak', 'retry'), label: 'Retry', emoji: icon('refresh'), disabled: pendingGrants === 0 }),
                  button({ id: customId('login-streak', 'tab', String(milestone?.days ?? 7), 'failed'), label: 'Failed', emoji: icon('warning') }),
                  button({ id: customId('login-streak', 'retries'), label: 'Retries', emoji: icon('clock') }),
                ],
              }),
            ];

    return { embeds: [embed], components: controls };
  },
};
