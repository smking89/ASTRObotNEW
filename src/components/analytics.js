import { AttachmentBuilder } from 'discord.js';
import { canViewAnalytics, analyticsParams } from '../panels/analytics.js';
import { analyticsCsv } from '../services/analytics-csv.js';
import { collectAnalytics, timeframeInfo, viewInfo } from '../services/analytics-insights.js';
import { PermissionError } from '../core/errors.js';
import { MessageFlags } from 'discord.js';
import { iconText } from '../ui/icons.js';

/** View dropdown, timeframe buttons and CSV export on the analytics panel. */
export default {
  id: 'analytics',
  access: 'player',
  async execute(ctx) {
    if (!canViewAnalytics(ctx)) {
      throw new PermissionError('Server owner', { message: 'Analytics is for the server owner and co-owners only.' });
    }

    const [action = 'view', view = 'overview', timeframe = '7d'] = ctx.args ?? [];
    const params = analyticsParams({ view, timeframe });

    if (action === 'view') params.view = String(ctx.values?.[0] ?? params.view);
    if (action === 'range') params.timeframe = timeframe;
    if (action !== 'csv') {
      await ctx.deferUpdate();
      return ctx.panel('analytics', params);
    }

    await ctx.defer({ ephemeral: true });
    const data = collectAnalytics({ guildId: ctx.guildId, timeframe: params.timeframe });
    const csv = analyticsCsv(data, {
      view: params.view,
      timeframeLabel: timeframeInfo(params.timeframe).label,
      guildName: ctx.guild?.name ?? String(ctx.guildId),
    });

    return ctx.reply(
      {
        content: `${iconText('analytics')} ${viewInfo(params.view).label} · ${timeframeInfo(params.timeframe).label}`,
        files: [new AttachmentBuilder(Buffer.from(csv, 'utf8'), { name: 'astrobot-analytics.csv' })],
      },
      { ephemeral: true },
    );
  },
};
