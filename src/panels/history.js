import { ButtonStyle } from 'discord.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { button, customId, row, stringSelect } from '../ui/components.js';
import { formatNumber } from '../utils/format.js';
import {
  HISTORY_FILTERS,
  HISTORY_PAGE_SIZE,
  HISTORY_TIMEFRAMES,
  historyFilter,
  historyPage,
  historyTimeframe,
} from '../services/history-service.js';

import { icon } from '../ui/icons.js';
const VIEW_LABEL = {
  masthead: '🏛️ Personal trophy case',
  server: '📜 Server timeline',
};

function filterOptions(current) {
  return HISTORY_FILTERS.map((entry) => ({
    label: entry.label,
    value: entry.id,
    default: entry.id === current,
  }));
}

function entryLine(entry) {
  const stamp = `<t:${Math.floor(entry.occurredAt / 1000)}:R>`;
  const who = entry.clanTag ? ` · [${entry.clanTag}]` : '';
  return `**${entry.title}** — ${stamp}${who}\n${entry.summary}`;
}

function controlRows({ view, target, params }) {
  const state = [view, target, params.filter, params.days, params.page];
  const rangeRow = row(
    ...HISTORY_TIMEFRAMES.map((days) =>
      button({
        id: customId('history', view, target, 'range', days, params.filter, 1),
        label: days === 365 ? '1 Year' : `${days} Days`,
        style: days === params.days ? ButtonStyle.Primary : ButtonStyle.Secondary,
      }),
    ),
    button({
      id: customId('history', view, target, 'page', params.days, params.filter, params.page - 1),
      label: 'Previous',
      emoji: icon('prev'),
      style: ButtonStyle.Secondary,
      disabled: params.page <= 1,
    }),
    button({
      id: customId('history', view, target, 'page', params.days, params.filter, params.page + 1),
      label: 'Next',
      emoji: icon('next'),
      style: ButtonStyle.Secondary,
      disabled: params.page >= params.pages,
    }),
  );

  return [
    row(
      stringSelect({
        id: customId('history', view, target, 'filter', state[3], state[2], 1),
        placeholder: 'Filter this history',
        options: filterOptions(params.filter),
      }),
    ),
    rangeRow,
  ];
}

/** Shared card body for /history and /timeline. */
export function historyView({ ctx, params = {}, view = 'masthead' }) {
  const target = view === 'server' ? '' : String(params.userId ?? ctx.userId);
  const page = historyPage({
    guildId: ctx.guildId,
    userId: view === 'server' ? null : target,
    filter: params.filter,
    days: params.days,
    page: params.page,
  });

  const filterLabel = historyFilter(page.filter).label;
  const window = page.days === 365 ? 'last year' : `last ${page.days} days`;
  const entries = page.entries.length
    ? page.entries.map(entryLine).join('\n\n')
    : 'Nothing here yet. Play a wipe, win an event or unlock a badge and it will show up.';

  if (view === 'server') {
    const embed = buildEmbed({
      title: VIEW_LABEL.server,
      color: COLORS.brand,
      description: `Everything that happened on this server in the ${window}.\n\n${entries}`,
      footer: `${filterLabel} · ${window} · page ${page.page} of ${page.pages} · ${page.total} record(s)`,
    });
    return { embeds: [embed], components: controlRows({ view, target, params: { ...page } }) };
  }

  const name = `<@${target}>`;
  const summary = page.summary ?? { eventWins: 0, podiums: 0, peakAstroScore: 0, bestStreak: 0 };
  const embed = buildEmbed({
    title: `${VIEW_LABEL.masthead}`,
    color: COLORS.gold,
    description: `${name}'s history for the ${window}.\n\n${entries}`,
    fields: [
      { name: '🏆 Event wins', value: formatNumber(summary.eventWins), inline: true },
      { name: '🥇 Wipe podiums', value: formatNumber(summary.podiums), inline: true },
      { name: '⭐ Peak Astro Score', value: formatNumber(summary.peakAstroScore), inline: true },
      { name: '🔥 Best streak', value: `${formatNumber(summary.bestStreak)} day(s)`, inline: true },
    ],
    footer: `${filterLabel} · ${window} · page ${page.page} of ${page.pages} · ${page.total} record(s)`,
  });
  return { embeds: [embed], components: controlRows({ view, target, params: { ...page } }) };
}

export { HISTORY_PAGE_SIZE, historyTimeframe };

/** /history panel. Private to the caller unless they pick another member. */
export default {
  id: 'history',
  ephemeral: true,
  async render({ ctx, params }) {
    return historyView({ ctx, params, view: 'masthead' });
  },
};
