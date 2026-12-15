import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import {
  clearEventPoint,
  customEventProblems,
  eventConfigSummary,
  eventDef,
  getCustomEventConfig,
  saveCustomEventConfig,
} from '../services/custom-event-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, channelSelect, customId, navRow, row } from '../ui/components.js';

/** Admin configuration for one custom event type. */
export default {
  id: 'events-config',
  async render({ ctx, params = {} }) {
    const type = eventDef(params.event)?.id ?? 'node_pyramid';
    const def = eventDef(type);
    if (!def || def.booth) {
      const embed = buildEmbed({
        title: '🎪 Event settings',
        color: COLORS.neutral,
        description: 'The Booth game settings are on its own panel. Press Back to open Server Events.',
      });
      return {
        embeds: [embed],
        components: [navRow({ backPanel: 'events' })],
      };
    }

    const config = getCustomEventConfig(ctx.guildId, type);
    const problems = customEventProblems(type, config);
    const embed = buildEmbed({
      title: `${def.emoji} ${def.label} settings`,
      color: config.enabled ? COLORS.brand : COLORS.neutral,
      description:
        (params.notice ? `${params.notice}\n\n` : '') +
        def.description +
        (problems.length ? `\n⚠️ ${problems.join(' ')}` : '\n✅ Ready to start.'),
      fields: [
        { name: 'Status', value: config.enabled ? '**On**' : '**Off**', inline: true },
        { name: 'Prize', value: config.prize > 0 ? `**${config.prize} coins**` : '**No prize**', inline: true },
        { name: 'Length', value: `**${config.durationMinutes} min**`, inline: true },
        { name: 'Reach radius', value: `**${config.radius} m**`, inline: true },
        {
          name: 'Announcement channel',
          value: config.channelId ? `<#${config.channelId}>` : 'Server events default',
          inline: true,
        },
        {
          name: 'Points',
          value: eventConfigSummary(config, type),
          inline: false,
        },
      ],
      footer: 'Gather POS reads your live server.printpos and saves this event point.',
    });

    const controls = [
      row(
        button({
          id: customId('events-config', 'toggle', type),
          label: config.enabled ? 'Turn off' : 'Turn on',
          emoji: config.enabled ? '⏸️' : '▶️',
          style: config.enabled ? ButtonStyle.Secondary : ButtonStyle.Success,
        }),
        button({
          id: customId('events-config', 'rules', type),
          label: 'Edit rules',
          emoji: '📝',
          style: ButtonStyle.Primary,
        }),
        button({ id: customId('events', 'refresh', type), label: 'Back', emoji: '↩️' }),
      ),
      row(
        channelSelect({
          id: customId('events-config', 'channel', type),
          placeholder: config.channelId ? 'Change the announcement channel' : 'Pick an announcement channel',
        }),
      ),
    ];

    const pointRow = def.points.map((point) =>
      button({
        id: customId('events-config', 'pos', type, point.key),
        label: `Gather POS (${point.label})`,
        emoji: '📍',
        style: ButtonStyle.Success,
      }),
    );
    if (pointRow.length > 0) controls.push(row(...pointRow));

    const anyPoint = def.points.some((point) => Boolean(config[point.key]));
    if (anyPoint || config.channelId) {
      const extra = [];
      if (anyPoint) {
        extra.push(
          button({
            id: customId('events-config', 'clearpos', type),
            label: 'Clear points',
            emoji: '🧹',
          }),
        );
      }
      if (config.channelId) {
        extra.push(
          button({
            id: customId('events-config', 'channelclear', type),
            label: 'Use default channel',
            emoji: '📣',
          }),
        );
      }
      controls.push(row(...extra));
    }

    controls.push(navRow({ backPanel: 'events', refreshArgs: ['events'] }));
    return { embeds: [embed], components: controls };
  },
};
