import { AttachmentBuilder, ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { PermissionError } from '../core/errors.js';
import { canViewAnalytics } from '../services/analytics-access.js';
import { collectAnalytics, insightsFor, TIMEFRAMES, timeframeInfo, viewInfo, VIEWS } from '../services/analytics-insights.js';
import { renderAnalyticsCard } from '../services/analytics-image.js';
import { verifiedActivitySummary } from '../services/ucord-read-model.js';

import { icon } from '../ui/icons.js';
const format = (value) => Number(value || 0).toLocaleString('en-US');
const pct = (value) => `${Math.max(0, Math.round(Number(value) || 0))}%`;
const move = (trend = 0) => (trend > 0 ? ` ▲ ${trend}%` : trend < 0 ? ` ▼ ${Math.abs(trend)}%` : ' · no change');

export { canViewAnalytics };

export function analyticsParams(params = {}) {
  const view = VIEWS.some((entry) => entry.id === params.view) ? params.view : 'overview';
  const timeframe = TIMEFRAMES.some((entry) => entry.id === params.timeframe) ? params.timeframe : '7d';
  return { view, timeframe };
}

const spark = (rows) => {
  if (!rows.length) return 'No samples yet';
  const max = Math.max(1, ...rows.map((row) => row.players));
  return rows
    .slice(0, 30)
    .map((row) => `D${row.day} ${'▁▂▃▄▅▆▇█'[Math.min(7, Math.ceil((row.players / max) * 7))]}`)
    .join(' · ');
};

function viewFields(data, view, label) {
  const kpis = data.kpis;
  if (view === 'server') {
    const best = data.primeHours.best;
    return [
      { name: 'Population', value: `Average **${format(data.population.avgPlayers)}** · Peak **${format(data.population.peakPlayers)}**`, inline: true },
      { name: 'Queue', value: `Average **${data.population.avgQueue}**`, inline: true },
      { name: 'Kills per hour', value: `**${data.killsPerHour}**`, inline: true },
      { name: 'Raid alerts', value: `**${format(data.raids)}**`, inline: true },
      {
        name: 'PlayStation vs console links',
        value: `PSN **${format(data.links.byPlatform.psn ?? 0)}** · Xbox **${format(data.links.byPlatform.xbox ?? 0)}**`,
        inline: true,
      },
      { name: 'Unlinked in game', value: `**${format(data.population.avgUnlinked)}** per sample`, inline: true },
      {
        name: 'Wipe population curve',
        value: spark(data.curve).slice(0, 1024),
      },
      {
        name: 'Busiest time',
        value: best.players
          ? `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][best.day]} ${String(best.hour).padStart(2, '0')}:00 · ${format(best.players)} players`
          : 'Not enough samples yet',
      },
    ];
  }

  if (view === 'retention') {
    const funnel = [
      ['Joined the server', data.base.joined || data.base.total],
      ['Passed Borderwall', data.base.borderwall || data.links.verified],
      ['Linked console name', data.links.total],
      ['Seen on the server', data.sessions.players],
      ['Played 3+ days', data.sessions.returned],
    ];
    return [
      { name: 'Onboarding funnel', value: funnel.map(([name, value]) => `${name}: **${format(value)}**`).join('\n').slice(0, 1024) },
      { name: 'Return from last wipe', value: pct(data.returning.percent), inline: true },
      { name: 'Active clans', value: format(data.clans.active), inline: true },
      { name: 'Average clan size', value: data.clans.avgSize, inline: true },
      { name: 'Team wars', value: format(data.clans.wars), inline: true },
      { name: 'ORP zones', value: format(data.clans.orp), inline: true },
      { name: 'Idle 48h+', value: format(data.clans.idle), inline: true },
      { name: 'New players', value: format(data.base.newPlayers), inline: true },
      { name: 'Active vs idle', value: `${format(data.base.active48)} active · ${format(data.base.idle)} idle`, inline: true },
    ];
  }

  if (view === 'features') {
    const modules = data.features.modules.slice(0, 8);
    return [
      {
        name: 'Modules by use',
        value: modules.length
          ? modules
              .map((entry) => `**${entry.module}** · ${format(entry.uses)} uses · ${format(entry.users)} users${move(entry.trend)} vs last wipe`)
              .join('\n')
              .slice(0, 1024)
          : 'No usage recorded yet.',
      },
      {
        name: 'Top commands and buttons',
        value: data.features.actions.length
          ? data.features.actions.slice(0, 8).map((entry) => `**${entry.action}** (${entry.module}) · ${format(entry.uses)}`).join('\n').slice(0, 1024)
          : 'No usage recorded yet.',
      },
      { name: 'Unused in 7 days', value: data.features.unused.join(', ') || 'Every module has use.' },
      { name: 'Tickets', value: `Open **${format(data.tickets.open)}** · Closed **${format(data.tickets.closed)}**`, inline: true },
      { name: 'First response', value: data.tickets.avgResponseMinutes ? `${format(data.tickets.avgResponseMinutes)} min` : 'No data', inline: true },
      { name: 'Poll turnout', value: `${format(data.engagement.votes)} votes · ${pct(data.engagement.linkedShare)} linked`, inline: true },
      { name: 'Battle pass', value: `Average tier **${data.engagement.avgTier}**`, inline: true },
      {
        name: 'Most active staff',
        value: data.tickets.staff.length
          ? data.tickets.staff.map((entry) => `<@${entry.id}> · ${format(entry.closed)} closed`).join('\n').slice(0, 1024)
          : 'No closed tickets yet.',
      },
    ];
  }

  if (view === 'economy') {
    return [
      { name: 'Earned', value: `${format(data.economy.earned)} coins`, inline: true },
      { name: 'Spent', value: `${format(data.economy.spent)} coins`, inline: true },
      { name: 'Inflation ratio', value: `${data.economy.inflation}×`, inline: true },
      { name: 'Net flow', value: `${data.economy.net >= 0 ? '+' : ''}${format(data.economy.net)} coins`, inline: true },
      { name: 'Casino net', value: `${format(data.economy.casinoNet)} coins`, inline: true },
      { name: '1v1 duels net', value: `${format(data.economy.duelsNet)} coins`, inline: true },
      { name: 'Jackpots net', value: `${format(data.economy.jackpotsNet)} coins`, inline: true },
      { name: 'Bounties net', value: `${format(data.economy.bountiesNet)} coins`, inline: true },
      { name: 'Auction volume', value: format(data.economy.auctions), inline: true },
      {
        name: 'VIP store revenue',
        value: `$${format(data.store?.revenue ?? 0)} · ${format(data.store?.sales ?? 0)} sale(s)`,
        inline: true,
      },
      {
        name: 'Store activity',
        value: `${format(data.store?.clicks ?? 0)} clicks · ${format(data.store?.pending ?? 0)} pending · ${format(data.store?.expired ?? 0)} ended`,
        inline: true,
      },
      {
        name: 'Licences (all servers)',
        value: `Active **${format(data.revenue.active)}** · Pro **${format(data.revenue.pro)}** · Max **${format(data.revenue.max)}**`,
      },
      {
        name: 'Licence revenue (estimate)',
        value:
          `New this period **$${format(data.revenue.periodValue)}** · ` +
          `New licences **${format(data.revenue.issued)}** · Seats sold **${format(data.revenue.seats)}**\n` +
          `MRR **$${format(data.revenue.mrr)}** · ARR **$${format(data.revenue.arr)}**`,
      },
      {
        name: 'Seats and add-ons',
        value: `All time **${format(data.licenses.active)}** grants · Seats **${format(data.licenses.totalSeats)}**`,
        value: data.licenses.tiers.length
          ? data.licenses.tiers
              .map((entry) => `**${entry.productId}** (${entry.kind}) · ${format(entry.count)} sold · ${format(entry.seats)} seat(s)`)
              .join('\n')
              .slice(0, 1024)
          : 'No add-on seats for this server yet.',
      },
      {
        name: 'Top kits and items',
        value: data.economy.kits.length
          ? data.economy.kits.map((entry) => `**${entry.productId}** · ${format(entry.count)}`).join('\n').slice(0, 1024)
          : 'No purchases in this period.',
      },
      {
        name: 'Biggest flows',
        value: data.economy.kinds.length
          ? data.economy.kinds.map((entry) => `**${entry.kind}** · ${format(entry.net)} coins`).join('\n').slice(0, 1024)
          : 'No transactions in this period.',
      },
    ];
  }

  return [
    { name: 'Linked players', value: `${format(kpis.linkedPlayers.value)}${move(kpis.linkedPlayers.trend)}`, inline: true },
    { name: 'Peak / average pop', value: `${format(kpis.population.value)} / ${format(kpis.population.average)}${move(kpis.population.trend)}`, inline: true },
    { name: 'Active share', value: `${pct(kpis.activeRatio.value)} of players spawned${move(kpis.activeRatio.trend)}`, inline: true },
    { name: 'Return from last wipe', value: `${pct(kpis.multiWipeReturn.value)}${move(kpis.multiWipeReturn.trend)}`, inline: true },
    { name: 'Top module', value: `${kpis.topModule.value} · ${format(kpis.topModule.uses)} uses${move(kpis.topModule.trend)}`, inline: true },
    { name: 'Net economy flow', value: `${kpis.netEconomy.value >= 0 ? '+' : ''}${format(kpis.netEconomy.value)} coins${move(kpis.netEconomy.trend)}`, inline: true },
    { name: `What this means · ${label}`, value: insightsFor(data).join('\n').slice(0, 1024) || 'Play a wipe and the insights appear here.' },
  ];
}

function controls({ view, timeframe }) {
  return [
    row(
      stringSelect({
        id: customId('analytics', 'view', view, timeframe),
        placeholder: 'Deep dive',
        options: VIEWS.map((entry) => ({ label: entry.label, value: entry.id, emoji: entry.emoji, default: entry.id === view })),
      }),
    ),
    row(
      ...TIMEFRAMES.map((entry) =>
        button({
          id: customId('analytics', 'range', view, entry.id),
          label: entry.label,
          style: entry.id === timeframe ? ButtonStyle.Primary : ButtonStyle.Secondary,
        }),
      ),
    ),
    row(
      button({
        id: customId('analytics', 'csv', view, timeframe),
        label: 'Export CSV',
        emoji: icon('mail'),
        style: ButtonStyle.Success,
      }),
    ),
    navRow({ backPanel: 'staff' }),
  ];
}

export default {
  id: 'analytics',
  ephemeral: true,
  async render({ ctx, params }) {
    if (!canViewAnalytics(ctx)) {
      throw new PermissionError('Server owner', { message: 'Analytics is for the server owner and co-owners only.' });
    }
    const { view, timeframe } = analyticsParams(params);
    const info = timeframeInfo(timeframe);
    const data = collectAnalytics({ guildId: ctx.guildId, timeframe });
    const label = viewInfo(view).label;
    const body = viewFields(data, view, info.label);

    // Verified RCON only. A broken or empty table adds nothing to the card.
    try {
      const verified = verifiedActivitySummary(ctx.guildId);
      if (verified.allTime.total > 0) {
        body.push({
          name: 'Verified RCON activity · 7 days',
          value: [
            `${format(verified.kills)} PvP kills · ${format(verified.deaths)} deaths · ${format(verified.sessions)} sessions`,
            `${format(verified.raidEvents)} raid alerts · ${format(verified.worldEvents)} world events · ${format(verified.adminEvents)} admin actions`,
            `All time: ${format(verified.allTime.total)} confirmed events`,
          ]
            .join('\n')
            .slice(0, 1024),
        });
      }
    } catch {
      // Analytics must render even when UCORD has no data yet.
    }

    const embed = buildEmbed({
      title: `📊 Server Intelligence · ${label}`,
      color: COLORS.brand,
      description: `Every number covers **${info.label.toLowerCase()}**. The card below is the quick summary.`,
      fields: body,
      footer: `${info.label} · data from RCON samples, sessions, tickets and economy rows`,
    });

    const files = [];
    if (view === 'overview') {
      const card = renderAnalyticsCard({
        title: `${ctx.guild?.name ?? 'Server'} · ${info.label}`,
        subtitle: label,
        kpis: [
          { label: 'Linked players', value: format(data.kpis.linkedPlayers.value) },
          { label: 'Peak population', value: format(data.kpis.population.value), trend: data.kpis.population.trend },
          { label: 'Active share', value: pct(data.kpis.activeRatio.value) },
          { label: 'Return from last wipe', value: pct(data.kpis.multiWipeReturn.value) },
          { label: 'Top module', value: data.kpis.topModule.value },
          { label: 'Net economy', value: format(data.kpis.netEconomy.value), trend: data.kpis.netEconomy.trend },
        ],
        footer: 'AstroBot · updated from live server data',
      });
      if (card) {
        files.push(new AttachmentBuilder(card, { name: 'analytics.png' }));
        embed.setImage('attachment://analytics.png');
      }
    }

    return { embeds: [embed], files, components: controls({ view, timeframe }) };
  },
};
