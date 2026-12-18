import { ButtonStyle } from 'discord.js';
import { listWipeProfiles } from '../db/repositories/wipes.js';
import { getServer } from '../db/repositories/servers.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import {
  WIPE_TYPES,
  minutesUntil,
  parseCountdowns,
  parseOptionalCountdowns,
  parseMapRotation,
  parseRefreshMessages,
  parseWipeMessages,
  restartCommandFor,
  restartDelayFor,
  nextCountdownTimes,
  WEEKDAY_NAMES,
} from '../services/wipe-service.js';
import { COLORS } from '../config/constants.js';
import { buildEmbed } from '../ui/embeds.js';
import { button, customId, navRow, row, stringSelect } from '../ui/components.js';
import { truncate } from '../utils/format.js';
import { formatTimeZone } from '../utils/timezone.js';

import { icon } from '../ui/icons.js';
/** Wipe schedules are per server row, so a network can wipe one map at a time. */
export default {
  id: 'wipe',
  async render({ ctx, params }) {
    const profiles = listWipeProfiles(ctx.guildId);
    const selected = params.selected ? profiles.find((profile) => profile.id === params.selected) ?? null : null;

    const rows = profiles.map((profile) => {
      const server = getServer(profile.server_id);
      const left = minutesUntil(profile);
      const when = left > 0 ? `in ${Math.ceil(left / 60)}h` : 'due now';
      const map = Number(profile.rotate_map) && parseMapRotation(profile.map_rotation).length ? ' · map rotation' : '';
      return `**${truncate(profile.name, 60)}** · ${server?.label ?? profile.server_id} · ${WIPE_TYPES[profile.wipe_type] ?? profile.wipe_type} · ${when}${map}`;
    });

    const fields = [
      {
        name: `Wipe profiles · ${profiles.length}`,
        value: truncate(rows.join('\n'), 1024) || 'No wipe profiles yet. Create one to schedule countdowns, restarts and map rotation.',
      },
    ];

    if (selected) {
      const server = getServer(selected.server_id);
      const rotation = parseMapRotation(selected.map_rotation);
      const messages = parseWipeMessages(selected.wipe_messages);
      const refreshMessages = parseRefreshMessages(selected.refresh_messages);
      const refreshFrequency =
        selected.refresh_frequency === 'weekly'
          ? `weekly on ${WEEKDAY_NAMES[Number(selected.refresh_weekday) || 0]}`
          : selected.refresh_frequency === 'interval'
            ? `every ${selected.refresh_interval_hours}h`
            : 'daily';
      fields.push(
        { name: 'Selected', value: `**${selected.name}** · ${server?.label ?? selected.server_id}`, inline: true },
        { name: 'Type', value: WIPE_TYPES[selected.wipe_type] ?? selected.wipe_type, inline: true },
        { name: 'Every', value: `${selected.interval_hours}h`, inline: true },
        { name: 'Next wipe', value: `<t:${Math.floor(selected.next_wipe_at / 1000)}:F>`, inline: true },
        { name: 'Countdowns', value: parseCountdowns(selected.countdowns).map((stage) => `${stage}m`).join(' · '), inline: true },
        {
          name: 'Automation',
          value: [
            Number(selected.auto_restart)
              ? `restart \`${restartCommandFor(selected)}\` · ${restartDelayFor(selected)}s delay`
              : 'no restart',
            Number(selected.rotate_map) ? `${rotation.length} map(s) in rotation` : 'no map rotation',
          ].join(' · '),
          inline: true,
        },
        {
          name: 'Announcements',
          value: [
            Number(selected.announce_in_discord ?? 1) ? 'Discord on' : 'Discord off',
            Number(selected.announce_in_game) ? 'in-game on' : 'in-game off',
          ].join(' · '),
          inline: true,
        },
        {
          name: 'Status',
          value: Number(selected.awaiting_online)
            ? 'Waiting for the server to come back'
            : selected.online_announced_at
              ? `Back online <t:${Math.floor(selected.online_announced_at / 1000)}:R>`
              : Number(selected.auto_restart)
                ? 'Scheduled'
                : 'Restart off',
          inline: true,
        },
        { name: '1st warning', value: truncate(messages.first.replace(/\n/g, ' '), 140), inline: false },
        {
          name: 'Mode',
          value: [
            Number(selected.is_test) ? '**TEST** (no commands, no countdowns)' : 'Live',
            Number(selected.widget) ? 'single countdown message' : 'new post each stage',
          ].join(' · '),
          inline: true,
        },
        {
          name: 'Channels',
          value: [
            selected.channel_id ? `main <#${selected.channel_id}>` : 'main: broadcasts',
            selected.final_channel_id ? `final <#${selected.final_channel_id}>` : null,
            selected.ping_role_id ? `ping <@&${selected.ping_role_id}>` : null,
          ]
            .filter(Boolean)
            .join(' · '),
          inline: true,
        },
        {
          name: 'Next countdowns',
          value:
            nextCountdownTimes(selected)
              .map((entry) => `${entry.stage}m <t:${Math.floor(entry.at / 1000)}:t>`)
              .join(' · ') || 'none left',
          inline: true,
        },
        {
          name: 'Imported schedule',
          value: (() => {
            try {
              return `${JSON.parse(selected.schedule ?? '[]').length} date(s)`;
            } catch {
              return '0 dates';
            }
          })(),
          inline: true,
        },
        {
          name: 'Refresh',
          value: Number(selected.refresh_enabled)
            ? [
                `${refreshFrequency} at ${selected.refresh_time ?? '04:00'}`,
                selected.next_refresh_at ? `next <t:${Math.floor(Number(selected.next_refresh_at) / 1000)}:F>` : 'next not set',
                `warnings ${parseOptionalCountdowns(selected.refresh_countdowns).map((stage) => `${stage}m`).join(' · ') || 'off'}`,
              ].join(' · ')
            : 'Off',
          inline: false,
        },
        {
          name: 'Refresh message',
          value: truncate(refreshMessages.first.replace(/\n/g, ' '), 140),
          inline: false,
        },
        {
          name: 'Countdown timers',
          value: `wipe ${Number(selected.timer) ? 'on' : 'off'} · refresh ${Number(selected.refresh_timer) ? 'on' : 'off'}`,
          inline: true,
        },
      );
    }

    const embed = buildEmbed({
      title: '🧨 Wipe Controller',
      color: COLORS.brand,
      description:
        params.notice ??
        'Each profile belongs to one connected server. Countdowns post at the configured stages, then the wipe runs the map rotation and optional restart.',
      fields,
      footer: `Times show in each reader's local time · schedule zone ${formatTimeZone(getGuildSettings(ctx.guildId).announcements?.timezone)} · plain text or HTML messages`,
    });

    if (params.confirm && selected) {
      return {
        embeds: [embed],
        components: [
          row(
            button({
              id: customId('wipe', 'runyes', selected.id),
              label: 'Confirm run now',
              emoji: icon('play'),
              style: ButtonStyle.Danger,
            }),
            button({ id: customId('wipe', 'cancel', selected.id), label: 'Cancel', style: ButtonStyle.Secondary }),
          ),
          navRow({ backPanel: 'server' }),
        ],
      };
    }

    const controls = [];

    if (profiles.length > 0) {
      controls.push(
        row(
          stringSelect({
            id: customId('wipe', 'select'),
            placeholder: 'Select a wipe profile',
            options: profiles.slice(0, 25).map((profile) => ({
              label: truncate(profile.name, 100),
              value: profile.id,
              description: truncate(`${getServer(profile.server_id)?.label ?? profile.server_id} · ${profile.wipe_type} · ${profile.interval_hours}h`, 100),
              default: profile.id === params.selected,
            })),
          }),
        ),
      );
    }

    if (selected) {
      controls.push(
        row(
          stringSelect({
            id: customId('wipe', 'tool', selected.id),
            placeholder: 'More tools',
            options: [
              { label: 'Refresh schedule', value: 'refresh', description: 'Refresh time, how often, warnings and on/off' },
              { label: 'Refresh now', value: 'refresh_now', description: 'Restart now without a wipe or map reset' },
              { label: 'Wipe countdown timer', value: 'timer', description: Number(selected.timer) ? 'On' : 'Off' },
              { label: 'Refresh countdown timer', value: 'refreshtimer', description: Number(selected.refresh_timer) ? 'On' : 'Off' },
              { label: 'Channels and ping role', value: 'channels', description: 'Main channel, final channel, ping role' },
              { label: 'Import schedule', value: 'import', description: 'Paste one date per line' },
              { label: 'Single countdown message', value: 'widget', description: Number(selected.widget) ? 'On' : 'Off' },
              { label: 'Test profile', value: 'test', description: Number(selected.is_test) ? 'On: no commands' : 'Off' },
              { label: 'Set map rotation', value: 'map' },
              { label: 'Delete profile', value: 'delete' },
            ],
          }),
        ),
      );
    }

    controls.push(
      row(
        button({ id: customId('wipe', 'create'), label: 'New profile', emoji: icon('plus'), style: ButtonStyle.Success }),
        button({
          id: customId('wipe', 'settime', selected?.id ?? 'none'),
          label: 'Set time',
          emoji: icon('clock'),
          disabled: !selected,
        }),
        button({
          id: customId('wipe', 'messages', selected?.id ?? 'none'),
          label: 'Messages',
          emoji: icon('templates'),
          disabled: !selected,
        }),
        button({
          id: customId('wipe', 'dry', selected?.id ?? 'none'),
          label: 'Dry run',
          emoji: icon('check'),
          disabled: !selected,
        }),
        button({
          id: customId('history', 'server', ctx.guildId, 'open', 365, 'wipe', 1),
          label: 'History',
          emoji: icon('wiki'),
        }),
      ),
      row(
        button({
          id: customId('wipe', 'ingame', selected?.id ?? 'none'),
          label: selected && Number(selected.announce_in_game) ? 'In-game on' : 'In-game off',
          emoji: icon('games'),
          disabled: !selected,
        }),
        button({
          id: customId('wipe', 'discord', selected?.id ?? 'none'),
          label: selected && Number(selected.announce_in_discord ?? 1) ? 'Discord on' : 'Discord off',
          emoji: icon('support'),
          disabled: !selected,
        }),
        button({
          id: customId('wipe', 'restart', selected?.id ?? 'none'),
          label: 'Restart setup',
          emoji: icon('refresh'),
          disabled: !selected,
        }),
        button({
          id: customId('wipe', 'run', selected?.id ?? 'none'),
          label: 'Run now',
          emoji: icon('play'),
          style: ButtonStyle.Primary,
          disabled: !selected,
        }),
        button({
          id: customId('wipe', 'toggle', selected?.id ?? 'none'),
          label: 'Toggle restart',
          emoji: icon('refresh'),
          disabled: !selected,
        }),
      ),
      navRow({ backPanel: 'server' }),
    );

    return { embeds: [embed], components: controls };
  },
};
