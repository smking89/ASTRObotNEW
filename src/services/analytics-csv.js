import { insightsFor, viewInfo } from './analytics-insights.js';

/**
 * CSV export for one view and timeframe. Sections are separated by a blank
 * line, so a spreadsheet opens each block cleanly. Text is quoted when needed.
 */

const cell = (value) => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

function section(title, rows) {
  return [`## ${title}`, ...rows.map((row) => row.map(cell).join(','))].join('\n');
}

export function analyticsCsv(data, { view = 'overview', timeframeLabel = 'Last 7 Days', guildName = '' } = {}) {
  const blocks = [
    section('Report', [
      ['Server', guildName || 'this server'],
      ['View', viewInfo(view).label],
      ['Timeframe', timeframeLabel],
      ['Generated', new Date().toISOString()],
    ]),
    section('Core KPIs', [
      ['Metric', 'Value', 'Trend %'],
      ['Linked players', data.links.total, data.kpis.linkedPlayers.trend],
      ['Average population', data.population.avgPlayers, ''],
      ['Peak population', data.population.peakPlayers, data.kpis.population.trend],
      ['Active vs idle', `${data.base.active48} / ${data.base.idle}`, data.kpis.activeRatio.trend],
      ['Multi-wipe return %', data.returning.percent, data.kpis.multiWipeReturn.trend],
      ['Top module', data.kpis.topModule.value, data.kpis.topModule.trend],
      ['Net economy flow', data.economy.net, data.kpis.netEconomy.trend],
    ]),
  ];

  if (view === 'server' || view === 'overview') {
    blocks.push(
      section('Population by wipe day', [
        ['Wipe day', 'Average players', 'Peak players'],
        ...data.curve.map((row) => [row.day, row.players, row.peak]),
      ]),
      section('Prime hours', [
        ['Weekday', 'Hour', 'Players'],
        ...data.primeHours.grid.flatMap((hours, day) =>
          hours.map((players, hour) => [day, hour, players]).filter((row) => row[2] > 0),
        ),
      ]),
      section('Combat tempo', [
        ['Metric', 'Value'],
        ['Kills per hour', data.killsPerHour],
        ['Raid alerts', data.raids],
      ]),
    );
  }

  if (view === 'retention' || view === 'overview') {
    blocks.push(
      section('Retention', [
        ['Metric', 'Value'],
        ['Spawned this period', data.sessions.players],
        ['Played 3 or more days', data.sessions.returned],
        ['Returned from last wipe %', data.returning.percent],
        ['Active clans', data.clans.active],
        ['Average clan size', data.clans.avgSize],
        ['Team wars', data.clans.wars],
        ['ORP zones', data.clans.orp],
        ['Idle 48h+', data.clans.idle],
      ]),
    );
  }

  if (view === 'features' || view === 'overview') {
    blocks.push(
      section('Modules', [
        ['Module', 'Uses', 'Unique users', 'Trend % vs last wipe'],
        ...data.features.modules.map((row) => [row.module, row.uses, row.users, row.trend]),
      ]),
      section('Top actions', [
        ['Module', 'Action', 'Uses'],
        ...data.features.actions.map((row) => [row.module, row.action, row.uses]),
      ]),
      section('Tickets and polls', [
        ['Metric', 'Value'],
        ['Open tickets', data.tickets.open],
        ['Closed tickets', data.tickets.closed],
        ['Average first response (min)', data.tickets.avgResponseMinutes],
        ['Poll votes', data.engagement.votes],
        ['Linked voter share %', data.engagement.linkedShare],
        ['Average battle pass tier', data.engagement.avgTier],
        ['Passed Borderwall', data.base.borderwall || data.links.verified],
      ]),
    );
  }

  if (view === 'economy' || view === 'overview') {
    blocks.push(
      section('Economy', [
        ['Metric', 'Value'],
        ['Earned', data.economy.earned],
        ['Spent', data.economy.spent],
        ['Net', data.economy.net],
        ['Inflation ratio', data.economy.inflation],
        ['Casino net', data.economy.casinoNet],
        ['1v1 duels net', data.economy.duelsNet],
        ['Jackpots net', data.economy.jackpotsNet],
        ['Bounties net', data.economy.bountiesNet],
        ['Auction volume', data.economy.auctions],
      ]),
      section('Top items', [
        ['Product', 'Redemptions'],
        ...data.economy.kits.map((row) => [row.productId, row.count]),
      ]),
      section('Licence and add-on sales', [
        ['Metric', 'Value'],
        ['All-time grants', data.licenses.active],
        ['New in period', data.licenses.issued],
        ['Seats sold in period', data.licenses.seats],
        ['All-time seats', data.licenses.totalSeats],
        ['Active platform licences', data.revenue.active],
        ['Pro licences', data.revenue.pro],
        ['Max licences', data.revenue.max],
        ['Licence revenue this period (USD)', data.revenue.periodValue],
        ['Monthly recurring revenue (USD)', data.revenue.mrr],
        ['Annual recurring revenue (USD)', data.revenue.arr],
        ['Product', 'Kind', 'Sold in period', 'Seats'],
        ...data.licenses.tiers.map((row) => [row.productId, row.kind, row.count, row.seats]),
      ]),
    );
  }

  if (view === 'overview') {
    blocks.push(section('Insights', [['Insight'], ...insightsFor(data).map((line) => [line])]));
  }

  return `\ufeff${blocks.join('\n\n')}\n`;
}
