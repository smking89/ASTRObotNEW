import { ButtonStyle } from 'discord.js';
import { COLORS } from '../config/constants.js';
import {
  customEventProblems,
  eventConfigSummary,
  eventDef,
  getCustomEventConfig,
} from '../services/custom-event-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, channelSelect, customId, navRow, row } from '../ui/components.js';

import { icon } from '../ui/icons.js';
const SETTINGS_TYPES = new Set([
  'node_pyramid',
  'node_houses',
  'gun_game',
  'alpha_pack',
  'shark_infestation',
  'boss_madness',
  'most_wanted',
  'docked_cargo',
  'fallout_nuke',
  'shrinking_ring',
  'timed_modifiers',
  'hot_zone',
  'treasure_hunt',
  'vehicle_rally',
  'wipe_eve',
]);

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
    const options = config.options ?? {};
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
          name: 'Trigger',
          value:
            options.repeatMinutes > 0
              ? `**Every ${options.repeatMinutes} min**${options.minPlayers > 0 ? ` · needs **${options.minPlayers}** online` : ''}`
              : options.minPlayers > 0
                ? `**${options.minPlayers}+ players online** · cooldown **${options.playerCooldownMinutes} min**`
                : '**Manual**',
          inline: true,
        },
        {
          name: 'Announcement channel',
          value: config.channelId ? `<#${config.channelId}>` : 'Server events default',
          inline: true,
        },
        {
          name: 'Quick Chat / emote',
          value: `Join **${options.quickChatJoin}** · Leave **${options.quickChatLeave}** · Reactions ${
            options.reactionsEnabled !== false ? `${options.joinEmoji} / ${options.leaveEmoji}` : 'off'
          }`,
          inline: false,
        },
        {
          name: 'Points and settings',
          value: eventConfigSummary(config, type),
          inline: false,
        },
      ],
      footer: 'Gather POS reads server.printpos. Join/leave messages and triggers are configured below.',
    });

    const anyPoint = def.points.some((point) => Boolean(config[point.key]));
    const hasHouses = (options.houses?.length ?? 0) > 0;
    const actionButtons = [
      button({
        id: customId('events-config', 'zone', type),
        label: 'Create Rust zone',
        emoji: icon('map'),
      }),
      button({ id: customId('events', 'refresh', type), label: 'Back', emoji: icon('back') }),
    ];
    if (anyPoint) {
      actionButtons.push(
        button({
          id: customId('events-config', 'clearpos', type),
          label: 'Clear points',
          emoji: icon('refresh'),
        }),
      );
    }
    if (hasHouses) {
      actionButtons.push(
        button({
          id: customId('events-config', 'clearhouses', type),
          label: 'Clear houses',
          emoji: icon('refresh'),
        }),
      );
    }
    if (config.channelId) {
      actionButtons.push(
        button({
          id: customId('events-config', 'channelclear', type),
          label: 'Use default channel',
          emoji: icon('announcements'),
        }),
      );
    }

    // Discord allows 5 action rows: keep the panel within that limit.
    const firstRow = [
      button({
        id: customId('events-config', 'toggle', type),
        label: config.enabled ? 'Turn off' : 'Turn on',
        emoji: icon(config.enabled ? 'pause' : 'play'),
        style: config.enabled ? ButtonStyle.Secondary : ButtonStyle.Success,
      }),
      button({
        id: customId('events-config', 'rules', type),
        label: 'Rules & trigger',
        emoji: icon('edit'),
        style: ButtonStyle.Primary,
      }),
      button({
        id: customId('events-config', 'messages', type),
        label: 'Join/leave messages',
        emoji: icon('support'),
      }),
      button({
        id: customId('events-config', 'discord', type),
        label: 'Discord post & emojis',
        emoji: icon('announcements'),
      }),
    ];
    if (SETTINGS_TYPES.has(type)) {
      firstRow.push(
        button({
          id: customId('events-config', 'settings', type),
          label: 'Game settings',
          emoji: icon('config'),
        }),
      );
    }

    const controls = [
      row(...firstRow),
      row(...actionButtons),
      row(
        channelSelect({
          id: customId('events-config', 'channel', type),
          placeholder: config.channelId ? 'Change the event post channel' : 'Pick the event post channel',
        }),
      ),
    ];

    const pointRow = def.points.map((point) =>
      button({
        id: customId('events-config', 'pos', type, point.key),
        label: `Gather POS (${point.label})`,
        emoji: icon('map'),
        style: ButtonStyle.Success,
      }),
    );
    if (type === 'node_houses') {
      pointRow.push(
        button({
          id: customId('events-config', 'housepos', type),
          label: 'Add Node House POS',
          emoji: icon('templates'),
          style: ButtonStyle.Success,
        }),
      );
    }
    if (type === 'hot_zone' || type === 'treasure_hunt' || type === 'vehicle_rally') {
      const extraLabel =
        type === 'hot_zone' ? 'Add Hot Zone POS' : type === 'treasure_hunt' ? 'Add Treasure POS' : 'Add Checkpoint POS';
      pointRow.push(
        button({
          id: customId('events-config', 'zonepos', type),
          label: extraLabel,
          emoji: icon('templates'),
          style: ButtonStyle.Success,
        }),
      );
    }
    if (pointRow.length > 0) controls.push(row(...pointRow));

    controls.push(
      navRow({
        backPanel: 'events',
        refreshArgs: ['events'],
        extra: [
          button({
            id: customId('events-config', 'concurrent', type),
            label: options.allowConcurrent ? 'Concurrent: On' : 'Concurrent: Off',
            emoji: icon('templates'),
            style: options.allowConcurrent ? ButtonStyle.Success : ButtonStyle.Secondary,
          }),
        ],
      }),
    );
    return { embeds: [embed], components: controls };
  },
};
