import { historyFilter, historyTimeframe } from '../services/history-service.js';

/**
 * Filters, timeframe buttons and pages for /history and /timeline.
 * The custom id carries the full view state: handler:view:target:action:days:filter:page.
 */
export default {
  id: 'history',
  access: 'player',
  async execute(ctx) {
    const [view = 'masthead', target = '', action = 'filter', days = '365', filter = 'all', page = '1'] = ctx.args ?? [];
    const server = view === 'server';
    const params = {
      days: historyTimeframe(days),
      filter: historyFilter(filter).id,
      page: Math.max(1, Math.trunc(Number(page)) || 1),
    };

    if (action === 'filter') {
      params.filter = historyFilter(ctx.values?.[0]).id;
      params.page = 1;
    }

    if (server) return ctx.panel('timeline', params);
    params.userId = String(target || ctx.userId);
    return ctx.panel('history', params);
  },
};
