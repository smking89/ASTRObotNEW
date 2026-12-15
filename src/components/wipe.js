import { TextInputStyle } from 'discord.js';
import { createWipeProfile, deleteWipeProfile, getWipeProfile, updateWipeProfile } from '../db/repositories/wipes.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { listServers } from '../db/repositories/servers.js';
import {
  executeRefresh,
  executeWipe,
  nextRefreshAt,
  nextWipeAt,
  parseCountdowns,
  parseOptionalCountdowns,
  parseMapRotation,
  parseRefreshFrequency,
  parseRefreshTime,
  parseWeekday,
  parseWipeMessages,
  restartDelayFor,
  WEEKDAY_NAMES,
  WIPE_TYPES,
  wipePreview,
} from '../services/wipe-service.js';
import { runtime } from '../core/runtime.js';
import { ValidationError } from '../core/errors.js';
import { modal, customId } from '../ui/components.js';
import { formatTimeZone, zonedParts, zonedTimeToUtc } from '../utils/timezone.js';

function serverFor(guildId, value) {
  const needle = String(value ?? '').trim().toLowerCase();
  if (!needle) throw new ValidationError('Name the connected server this profile belongs to.');
  const server = listServers(guildId).find(
    (entry) => entry.id.toLowerCase() === needle || entry.label.toLowerCase() === needle,
  );
  if (!server) throw new ValidationError(`No connected server named "${value}". Check /server manage.`);
  return server;
}

function parseWipeDate(value, timeZone) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) throw new ValidationError('Use the format YYYY-MM-DD HH:MM, for example 2026-12-01 20:30.');

  const hours = Number(match[4]);
  const minutes = Number(match[5]);
  if (hours > 23 || minutes > 59) throw new ValidationError('That clock time is not valid.');

  const wall = { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), hour: hours, minute: minutes };
  const zone = formatTimeZone(timeZone);
  const timestamp = zonedTimeToUtc(wall, zone);
  const roundTrip = zonedParts(timestamp, zone);
  if (
    roundTrip.year !== wall.year ||
    roundTrip.month !== wall.month ||
    roundTrip.day !== wall.day ||
    roundTrip.hour !== wall.hour ||
    roundTrip.minute !== wall.minute
  ) {
    throw new ValidationError('That date/time does not exist in this timezone.');
  }
  if (timestamp <= Date.now()) throw new ValidationError('Pick a wipe time in the future.');
  return timestamp;
}

function channelIdFrom(value, guild) {
  const input = String(value ?? '').trim();
  if (!input) return null;
  const cleaned = input.replace(/[<#>]/g, '');
  if (!guild) {
    if (!/^\d{17,20}$/.test(cleaned)) throw new ValidationError('Pick a channel with #mention or its name.');
    return cleaned;
  }
  const wantedName = input.replace(/^#/, '').toLowerCase();
  const channel =
    guild.channels?.cache?.get?.(cleaned) ??
    guild.channels?.cache?.find?.((entry) => String(entry.name ?? '').toLowerCase() === wantedName);
  if (!channel) throw new ValidationError('I cannot find that channel in this server. Use its name or #mention.');
  return channel.id;
}

function roleIdFrom(value, guild) {
  const input = String(value ?? '').trim();
  if (!input) return null;
  const cleaned = input.replace(/[<@&>]/g, '');
  if (!guild) {
    if (!/^\d{17,20}$/.test(cleaned)) throw new ValidationError('Pick a role with @mention or its name.');
    return cleaned;
  }
  const wantedName = input.replace(/^@/, '').toLowerCase();
  const role =
    guild.roles?.cache?.get?.(cleaned) ??
    guild.roles?.cache?.find?.((entry) => String(entry.name ?? '').toLowerCase() === wantedName);
  if (!role) throw new ValidationError('I cannot find that role in this server. Use its name or @mention.');
  return role.id;
}

function removeWipeProfile(ctx, profile) {
  deleteWipeProfile(profile.id);
  return ctx.panel('wipe', { notice: `Deleted **${profile.name}**.` });
}

function mapRotationModal(profile) {
  const current = parseMapRotation(profile.map_rotation)[0];
  return modal({
    id: customId('wipe', 'map', profile.id),
    title: 'Set map rotation',
    fields: [
      { id: 'seed', label: 'Seed (blank clears rotation)', value: current?.seed ? String(current.seed) : '', required: false, maxLength: 12 },
      { id: 'worldsize', label: 'World size', value: current?.worldsize ? String(current.worldsize) : '', required: false, maxLength: 8 },
      { id: 'levelurl', label: 'Custom map URL (optional)', value: current?.levelurl ?? '', required: false, maxLength: 200 },
    ],
  });
}

/** Wipe controller buttons and modals. */
export default {
  id: 'wipe',
  access: 'admin',
  async execute(ctx) {
    const [action, profileId] = ctx.args;

    if (action === 'open') return ctx.panel('wipe');

    if (action === 'select') {
      return ctx.panel('wipe', { selected: ctx.values?.[0] ?? profileId });
    }

    if (action === 'create') {
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('wipe', 'create'),
            title: 'New wipe profile',
            fields: [
              { id: 'name', label: 'Profile name', placeholder: 'Weekly BP wipe', required: true, maxLength: 60 },
              { id: 'server', label: 'Server name', placeholder: 'Main Server', required: true, maxLength: 100 },
              { id: 'type', label: 'Type: bp or full', placeholder: 'bp', required: false, maxLength: 4 },
              { id: 'interval', label: 'Interval in hours', placeholder: '168', required: true, maxLength: 5 },
              { id: 'channel', label: 'Announcement channel (name or #mention, optional)', required: false, maxLength: 100 },
            ],
          }),
        );
      }

      const server = serverFor(ctx.guildId, ctx.option('server'));
      const wipeType = String(ctx.option('type') ?? 'bp').trim().toLowerCase();
      if (!(wipeType in WIPE_TYPES)) throw new ValidationError('Wipe type must be bp or full.');

      const intervalHours = Number(ctx.option('interval'));
      if (!Number.isFinite(intervalHours) || intervalHours < 1 || intervalHours > 8760) {
        throw new ValidationError('Interval must be between 1 and 8760 hours.');
      }

      const channelId = channelIdFrom(ctx.option('channel'), ctx.guild);
      const profile = createWipeProfile({
        guildId: ctx.guildId,
        serverId: server.id,
        name: String(ctx.option('name') ?? '').trim().slice(0, 60),
        wipeType,
        intervalHours: Math.trunc(intervalHours),
        nextWipeAt: nextWipeAt(Date.now(), intervalHours),
        channelId,
        countdowns: parseCountdowns('60,30,10'),
      });

      return ctx.panel('wipe', { selected: profile.id, notice: `Created **${profile.name}**.` });
    }

    const profile = profileId && profileId !== 'none' ? getWipeProfile(profileId) : null;
    if (profile && profile.guild_id !== ctx.guildId) throw new ValidationError('That profile belongs to another server.');
    if (!profile) throw new ValidationError('That wipe profile no longer exists.');

    if (action === 'dry') {
      const preview = wipePreview(profile);
      const stages = preview.stages.length
        ? preview.stages.map((entry) => `${entry.stage}m at <t:${Math.floor(entry.at / 1000)}:t>`).join(' · ')
        : 'No countdown left before this wipe.';
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: [
          `Dry run for **${profile.name}**. Nothing was sent.`,
          `Test profile: ${preview.test ? 'yes' : 'no'}.`,
          `Next countdowns: ${stages}.`,
          `RCON commands: ${preview.commands.length ? `\`${preview.commands.join('` · `')}\`` : 'none'}.`,
        ].join('\n'),
      });
    }

    if (action === 'tool') {
      const tool = String(ctx.values?.[0] ?? '');
      if (tool === 'refresh') {
        const zone = formatTimeZone(getGuildSettings(ctx.guildId).announcements?.timezone);
        return ctx.modal(
          modal({
            id: customId('wipe', 'refresh', profile.id),
            title: 'Server refresh schedule',
            fields: [
              {
                id: 'enabled',
                label: 'Refresh on? yes or no',
                value: Number(profile.refresh_enabled) ? 'yes' : 'no',
                placeholder: 'yes',
                required: false,
                maxLength: 5,
              },
              {
                id: 'time',
                label: `Refresh time (${zone}, HH:MM)`,
                value: profile.refresh_time ?? '04:00',
                placeholder: '04:00',
                required: false,
                maxLength: 5,
              },
              {
                id: 'frequency',
                label: 'How often: daily, weekly, or hours (e.g. 12)',
                value:
                  profile.refresh_frequency === 'interval'
                    ? String(profile.refresh_interval_hours ?? 24)
                    : profile.refresh_frequency ?? 'daily',
                placeholder: 'daily',
                required: false,
                maxLength: 30,
              },
              {
                id: 'weekday',
                label: 'Weekly day (Monday-Sunday, weekly only)',
                value:
                  profile.refresh_weekday == null ? '' : WEEKDAY_NAMES[Number(profile.refresh_weekday)] ?? '',
                placeholder: 'Monday',
                required: false,
                maxLength: 10,
              },
              {
                id: 'countdowns',
                label: 'Refresh warning minutes (blank = off)',
                value: profile.refresh_countdowns ?? '15,5',
                placeholder: '15,5',
                required: false,
                maxLength: 60,
              },
            ],
          }),
        );
      }
      if (tool === 'timer') {
        const enabled = !Number(profile.timer);
        updateWipeProfile(profile.id, { timer: enabled ? 1 : 0, timer_channel_id: null, timer_message_id: null });
        return ctx.panel('wipe', {
          selected: profile.id,
          notice: `Wipe countdown timer ${enabled ? 'enabled' : 'disabled'}.`,
        });
      }
      if (tool === 'refreshtimer') {
        const enabled = !Number(profile.refresh_timer);
        updateWipeProfile(profile.id, {
          refresh_timer: enabled ? 1 : 0,
          refresh_timer_channel_id: null,
          refresh_timer_message_id: null,
        });
        return ctx.panel('wipe', {
          selected: profile.id,
          notice: `Refresh countdown timer ${enabled ? 'enabled' : 'disabled'}.`,
        });
      }
      if (tool === 'refresh_now') {
        await ctx.deferUpdate();
        const result = await executeRefresh(profile, { client: ctx.client, rconManager: runtime.rconManager });
        return ctx.panel('wipe', {
          selected: profile.id,
          notice: [
            `Refreshed **${profile.name}**.`,
            result.commands.length ? `Sent \`${result.commands.join('` · `')}\`.` : 'No refresh command sent (test profile).',
            `Next refresh: <t:${Math.floor(result.next / 1000)}:F>.`,
            result.errors.length ? `Warnings: ${result.errors.slice(0, 3).join('; ')}` : null,
          ]
            .filter(Boolean)
            .join('\n'),
        });
      }
      if (tool === 'widget') {
        const enabled = !Number(profile.widget);
        updateWipeProfile(profile.id, { widget: enabled ? 1 : 0, widget_message_id: null, widget_channel_id: null });
        return ctx.panel('wipe', { selected: profile.id, notice: `Single countdown message ${enabled ? 'enabled' : 'disabled'}.` });
      }
      if (tool === 'test') {
        const enabled = !Number(profile.is_test);
        updateWipeProfile(profile.id, { is_test: enabled ? 1 : 0 });
        return ctx.panel('wipe', {
          selected: profile.id,
          notice: enabled ? 'Test profile on: no RCON commands and no restart.' : 'Test profile off: real commands are allowed.',
        });
      }
      if (tool === 'channels') {
        return ctx.modal(
          modal({
            id: customId('wipe', 'channels', profile.id),
            title: 'Countdown channels',
            fields: [
              { id: 'channel', label: 'Main channel (name or #mention, blank = broadcasts)', value: profile.channel_id ? `<#${profile.channel_id}>` : '', required: false, maxLength: 100 },
              { id: 'final', label: 'Final warning channel (name or #mention, optional)', value: profile.final_channel_id ? `<#${profile.final_channel_id}>` : '', required: false, maxLength: 100 },
              { id: 'role', label: 'Role to ping on final warning (name or @mention, optional)', value: profile.ping_role_id ? `<@&${profile.ping_role_id}>` : '', required: false, maxLength: 100 },
            ],
          }),
        );
      }
      if (tool === 'delete') return removeWipeProfile(ctx, profile);
      if (tool === 'map') return ctx.modal(mapRotationModal(profile));
      if (tool === 'import') {
        return ctx.modal(
          modal({
            id: customId('wipe', 'import', profile.id),
            title: 'Import wipe schedule',
            fields: [
              {
                id: 'dates',
                label: 'One date per line (YYYY-MM-DD HH:MM)',
                placeholder: '2026-12-20 20:00\n2026-12-27 20:00',
                required: true,
                style: TextInputStyle.Paragraph,
                maxLength: 2000,
              },
            ],
          }),
        );
      }
    }

    if (action === 'refresh') {
      if (!ctx.isModal) {
        const zone = formatTimeZone(getGuildSettings(ctx.guildId).announcements?.timezone);
        return ctx.modal(
          modal({
            id: customId('wipe', 'refresh', profile.id),
            title: 'Server refresh schedule',
            fields: [
              { id: 'enabled', label: 'Refresh on? yes or no', value: Number(profile.refresh_enabled) ? 'yes' : 'no', placeholder: 'yes', required: false, maxLength: 5 },
              { id: 'time', label: `Refresh time (${zone}, HH:MM)`, value: profile.refresh_time ?? '04:00', placeholder: '04:00', required: false, maxLength: 5 },
              { id: 'frequency', label: 'How often: daily, weekly, or hours (e.g. 12)', value: profile.refresh_frequency === 'interval' ? String(profile.refresh_interval_hours ?? 24) : profile.refresh_frequency ?? 'daily', placeholder: 'daily', required: false, maxLength: 30 },
              { id: 'weekday', label: 'Weekly day (Monday-Sunday, weekly only)', value: profile.refresh_weekday == null ? '' : WEEKDAY_NAMES[Number(profile.refresh_weekday)] ?? '', placeholder: 'Monday', required: false, maxLength: 10 },
              { id: 'countdowns', label: 'Refresh warning minutes (blank = off)', value: profile.refresh_countdowns ?? '15,5', placeholder: '15,5', required: false, maxLength: 60 },
            ],
          }),
        );
      }

      const zone = formatTimeZone(getGuildSettings(ctx.guildId).announcements?.timezone);
      const rawEnabled = String(ctx.option('enabled') ?? '').trim().toLowerCase();
      const enabled = ['yes', 'true', 'on', '1', 'enabled'].includes(rawEnabled);
      const time = parseRefreshTime(ctx.option('time') ?? '04:00');
      const parsed = parseRefreshFrequency(ctx.option('frequency') ?? 'daily');
      const weekday = parsed.frequency === 'weekly' ? parseWeekday(ctx.option('weekday')) : null;
      if (parsed.frequency === 'weekly' && weekday == null) {
        throw new ValidationError('Weekly refresh needs a weekday, for example Monday.');
      }
      const stages = parseOptionalCountdowns(ctx.option('countdowns'));
      const next = enabled
        ? nextRefreshAt(
            {
              refresh_frequency: parsed.frequency,
              refresh_interval_hours: parsed.intervalHours,
              refresh_time: time,
              refresh_weekday: weekday,
            },
            Date.now(),
            zone,
          )
        : null;
      updateWipeProfile(profile.id, {
        refresh_enabled: enabled ? 1 : 0,
        refresh_frequency: parsed.frequency,
        refresh_interval_hours: parsed.intervalHours,
        refresh_time: time,
        refresh_weekday: weekday,
        refresh_countdowns: stages.join(','),
        next_refresh_at: next,
        announced_refresh_stages: '',
        refresh_awaiting_online: 0,
        refresh_online_after: null,
        refresh_online_announced_at: null,
      });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: enabled
          ? `Server refresh saved: ${parsed.frequency === 'weekly' ? `weekly on ${WEEKDAY_NAMES[weekday]}` : parsed.frequency === 'interval' ? `every ${parsed.intervalHours}h` : 'daily'} at ${time} (${zone}). Next one is <t:${Math.floor(next / 1000)}:F>.`
          : 'Server refresh disabled.',
      });
    }

    if (action === 'channels') {
      const main = channelIdFrom(ctx.option('channel'), ctx.guild);
      const final = channelIdFrom(ctx.option('final'), ctx.guild);
      const role = roleIdFrom(ctx.option('role'), ctx.guild);
      updateWipeProfile(profile.id, { channel_id: main, final_channel_id: final, ping_role_id: role || null });
      return ctx.panel('wipe', { selected: profile.id, notice: 'Countdown channels saved.' });
    }

    if (action === 'import') {
      const zone = formatTimeZone(getGuildSettings(ctx.guildId).announcements?.timezone);
      const dates = [];
      for (const line of String(ctx.option('dates') ?? '').split(/\n/)) {
        if (!line.trim()) continue;
        try {
          dates.push(parseWipeDate(line.trim(), zone));
        } catch {
          // Past or malformed lines are skipped; the user sees the count below.
        }
      }
      if (!dates.length) throw new ValidationError('No future dates found. Use YYYY-MM-DD HH:MM, one per line.');
      dates.sort((a, b) => a - b);
      updateWipeProfile(profile.id, {
        schedule: JSON.stringify(dates),
        next_wipe_at: dates[0],
        announced_stages: '',
        awaiting_online: 0,
        online_after: null,
        online_announced_at: null,
      });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: `Imported ${dates.length} wipe date(s). Next one is <t:${Math.floor(dates[0] / 1000)}:F> (${zone}).`,
      });
    }

    if (action === 'run' || action === 'confirm') {
      return ctx.panel('wipe', { selected: profile.id, confirm: profile.id });
    }

    if (action === 'cancel') {
      return ctx.panel('wipe', { selected: profile.id });
    }

    if (action === 'delete') return removeWipeProfile(ctx, profile);

    if (action === 'toggle') {
      updateWipeProfile(profile.id, { auto_restart: Number(profile.auto_restart) ? 0 : 1 });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: Number(profile.auto_restart) ? 'Automatic restart disabled.' : 'Automatic restart enabled.',
      });
    }

    if (action === 'map') {
      if (!ctx.isModal) return ctx.modal(mapRotationModal(profile));

      const seed = Number(ctx.option('seed'));
      const worldsize = Number(ctx.option('worldsize'));
      const levelurl = String(ctx.option('levelurl') ?? '').trim();
      const rotation = seed > 0 || levelurl ? [{ seed: seed || 0, worldsize: worldsize || 0, levelurl: levelurl || null }] : [];

      updateWipeProfile(profile.id, {
        map_rotation: JSON.stringify(rotation),
        rotate_map: rotation.length ? 1 : 0,
        rotation_index: 0,
      });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: rotation.length ? 'Map rotation saved for the next wipe.' : 'Map rotation cleared.',
      });
    }

    if (action === 'settime') {
      const zone = formatTimeZone(getGuildSettings(ctx.guildId).announcements?.timezone);
      if (!ctx.isModal) {
        return ctx.modal(
          modal({
            id: customId('wipe', 'settime', profile.id),
            title: 'Set wipe date and time',
            fields: [
              {
                id: 'datetime',
                label: `Date/time (${zone})`,
                placeholder: '2026-12-01 20:30',
                required: true,
                maxLength: 16,
              },
            ],
          }),
        );
      }

      const runAt = parseWipeDate(ctx.option('datetime'), zone);
      updateWipeProfile(profile.id, {
        next_wipe_at: runAt,
        announced_stages: '',
        awaiting_online: 0,
        online_after: null,
        online_announced_at: null,
      });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: `Next wipe set to <t:${Math.floor(runAt / 1000)}:F> in **${zone}**.`,
      });
    }

    if (action === 'messages') {
      if (!ctx.isModal) {
        const messages = parseWipeMessages(profile.wipe_messages);
        return ctx.modal(
          modal({
            id: customId('wipe', 'messages', profile.id),
            title: 'Countdown messages',
            fields: [
              { id: 'first', label: '1st warning', value: messages.first, required: false, style: TextInputStyle.Paragraph, maxLength: 1800 },
              { id: 'second', label: '2nd warning', value: messages.second, required: false, style: TextInputStyle.Paragraph, maxLength: 1800 },
              { id: 'third', label: '3rd warning', value: messages.third, required: false, style: TextInputStyle.Paragraph, maxLength: 1800 },
              { id: 'online', label: 'Back-online announcement', value: messages.online, required: false, style: TextInputStyle.Paragraph, maxLength: 1800 },
              {
                id: 'stages',
                label: 'Countdown minutes',
                value: parseCountdowns(profile.countdowns).join(','),
                placeholder: '60,30,10',
                required: false,
                maxLength: 60,
              },
            ],
          }),
        );
      }

      const messages = parseWipeMessages({
        first: ctx.option('first'),
        second: ctx.option('second'),
        third: ctx.option('third'),
        online: ctx.option('online'),
      });
      updateWipeProfile(profile.id, {
        wipe_messages: JSON.stringify(messages),
        countdowns: parseCountdowns(ctx.option('stages')).join(','),
        announced_stages: '',
      });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: 'Wipe messages saved. Plain text and simple HTML both work.',
      });
    }

    if (action === 'discord') {
      const enabled = !Number(profile.announce_in_discord ?? 1);
      updateWipeProfile(profile.id, { announce_in_discord: enabled ? 1 : 0 });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: `Discord countdowns ${enabled ? 'enabled' : 'disabled'}.`,
      });
    }

    if (action === 'ingame') {
      const enabled = !Number(profile.announce_in_game);
      updateWipeProfile(profile.id, { announce_in_game: enabled ? 1 : 0 });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: enabled ? 'In-game `global.say` warnings enabled.' : 'In-game warnings disabled.',
      });
    }

    if (action === 'restart') {
      if (!ctx.isModal) {
        const delay = restartDelayFor(profile);
        const command = String(profile.restart_command ?? 'restart').trim().replace(/\s+\d{1,4}$/, '') || 'restart';
        return ctx.modal(
          modal({
            id: customId('wipe', 'restart', profile.id),
            title: 'Restart setup',
            fields: [
              {
                id: 'command',
                label: 'Restart command (without delay)',
                value: command,
                placeholder: 'restart',
                required: true,
                maxLength: 80,
              },
              {
                id: 'delay',
                label: 'Restart delay (seconds)',
                value: String(delay),
                placeholder: '300',
                required: false,
                maxLength: 4,
              },
            ],
          }),
        );
      }

      const command = String(ctx.option('command') ?? '').trim();
      if (!command || command.length > 80) throw new ValidationError('Restart command is required (80 characters max).');
      if (/\s+\d{1,4}$/.test(command)) {
        throw new ValidationError('Put the restart delay in its own field, e.g. command `restart` and delay `300`.');
      }

      const delay = Number(ctx.option('delay') ?? 0);
      if (!Number.isInteger(delay) || delay < 0 || delay > 3600) {
        throw new ValidationError('Restart delay must be a whole number from 0 to 3600 seconds.');
      }

      updateWipeProfile(profile.id, { restart_command: command, restart_delay: delay });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: `Restart saved: \`${command}\` with a ${delay}s delay.`,
      });
    }

    if (action === 'runyes') {
      await ctx.deferUpdate();
      const result = await executeWipe(profile, { client: ctx.client, rconManager: runtime.rconManager });
      return ctx.panel('wipe', {
        selected: profile.id,
        notice: [
          `Ran **${profile.name}**.`,
          result.commands.length ? `Sent ${result.commands.length} RCON command(s).` : 'No RCON commands configured.',
          result.awaitingOnline ? 'Waiting for the server to reconnect before posting the back-online announcement.' : null,
          result.errors.length ? `Warnings: ${result.errors.slice(0, 3).join('; ')}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    }

    return ctx.panel('wipe');
  },
};
