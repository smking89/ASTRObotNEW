import { MessageFlags } from 'discord.js';
import { buildEmbed } from '../../ui/embeds.js';
import { COLORS } from '../../config/constants.js';
import { checkPreviewHealth } from '../../services/preview-health.js';
import { truncate } from '../../utils/format.js';

/** Runs the preview health check now and shows the result. */
export default {
  name: 'health',
  description: 'Run the preview health check now.',
  access: 'developer',
  async execute(ctx) {
    await ctx.defer({ ephemeral: true });
    const report = await checkPreviewHealth({ client: ctx.client, notify: false });

    if (report.length === 0) {
      await ctx.edit({
        embeds: [
          buildEmbed({
            title: 'Preview health',
            color: COLORS.info,
            description: 'No guild has a preview channel, so there is nothing to check.',
          }),
        ],
      });
      return;
    }

    const lines = report.map((entry) => {
      const state = entry.issues.length === 0 ? '✅ OK' : `⚠️ ${entry.issues.length} issue(s)`;
      const fixed = entry.autoFixed ? ' · index rebuilt' : '';
      const detail = entry.issues.length ? `\n${entry.issues.slice(0, 4).map((issue) => `  • ${issue}`).join('\n')}` : '';
      return `**${entry.guildName}** · ${state}${fixed}${detail}`;
    });

    await ctx.edit({
      embeds: [
        buildEmbed({
          title: 'Preview health',
          color: report.every((entry) => entry.issues.length === 0) ? COLORS.success : COLORS.warning,
          description: truncate(lines.join('\n\n'), 3900),
          footer: 'No staff alert was sent by this manual check',
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
  },
};
