import { COLORS } from '../config/constants.js';
import { createLogger } from '../core/logger.js';
import { ValidationError } from '../core/errors.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getServer } from '../db/repositories/servers.js';
import {
  listAllWipeProfiles,
  listAllWipeProfilesAwaitingOnline,
  listAllWipeProfilesAwaitingRefreshOnline,
  listWipeProfiles,
  listWipeProfilesAwaitingOnline,
  listWipeProfilesAwaitingRefreshOnline,
  updateWipeProfile,
} from '../db/repositories/wipes.js';
import { resetWipeCoordinateData } from './wipe-reset.js';
import { addZonedDays, formatTimeZone, weekdayOf, zonedParts, zonedTimeToUtc } from '../utils/timezone.js';
import { stripUnicodeEmoji } from '../utils/text.js';
import { buildEmbed } from '../ui/embeds.js';
import { htmlToMarkdown, htmlToPlainText } from '../utils/html.js';
import { topPlayers } from '../db/repositories/players.js';
import { listTeams } from '../db/repositories/teams.js';
import { recordWipeSnapshot } from './history-service.js';
import { buildWipeRecapEmbed } from './wipe-recap-service.js';
import { saveGuildMapInfo } from './map-info-service.js';

const log = createLogger('wipe');

export const WIPE_TYPES = Object.freeze({ bp: 'Blueprint wipe', full: 'Full wipe' });

export const DEFAULT_WIPE_MESSAGES = Object.freeze({
  first: '🧨 **{wipe} in {minutes} minutes** — {server}\nSave your loot and get to safety.',
  second: '⚠️ **{minutes} minutes until the {wipe}** — {server}\nFinish your fights and store your gear.',
  third: '🚨 **{minutes} minutes left** — {server} is going down for the {wipe}.',
  online: '✅ **{server} is back online** — the {wipe} is complete. Queue up!',
});

export const DEFAULT_REFRESH_MESSAGES = Object.freeze({
  first: '🔄 **Server refresh in {minutes} minutes** — {server}',
  second: '⚠️ **{minutes} minutes until the server refresh** — {server}',
  third: '🚨 **{minutes} minutes left** — {server} is restarting for a refresh.',
  online: '✅ **{server} is back online** — the refresh is complete.',
});

export const WEEKDAY_NAMES = Object.freeze([
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]);

export function parseWipeMessages(value) {
  return parseMessages(value, DEFAULT_WIPE_MESSAGES);
}

export function parseRefreshMessages(value) {
  return parseMessages(value, DEFAULT_REFRESH_MESSAGES);
}

function parseMessages(value, defaults) {
  let data = value;
  if (typeof value === 'string') {
    try {
      data = JSON.parse(value);
    } catch {
      data = null;
    }
  }

  const messages = {};
  for (const key of Object.keys(defaults)) {
    const text = data && typeof data[key] === 'string' ? data[key].trim() : '';
    messages[key] = text || defaults[key];
  }
  return messages;
}

/** Renders placeholders and converts optional HTML for Discord or RCON. */
export function renderWipeMessage(template, vars = {}, mode = 'discord') {
  const raw = String(template ?? '').replace(/\{(minutes|server|wipe|time)\}/gi, (match, key) =>
    String(vars[key.toLowerCase()] ?? match),
  );
  if (mode === 'game') return stripUnicodeEmoji(htmlToPlainText(raw)).trim().slice(0, 240);
  return htmlToMarkdown(raw).slice(0, 1900);
}

/** Rust console command used for in-game messages. */
export function gameSayCommand(text) {
  const line = htmlToPlainText(text).replaceAll('"', "'").slice(0, 240);
  // No quotes: the console prints them as part of the message.
  return line ? `global.say ${line}` : null;
}

/** `restart 300` means wait at least five minutes before calling it online. */
export function parseRestartDelay(command) {
  const match = /(\d{1,4})\s*$/.exec(String(command ?? '').trim());
  return match ? Math.max(0, Math.min(3600, Number(match[1]))) : 0;
}

/** Saved delay wins; legacy profiles fall back to `restart 300`-style commands. */
export function restartDelayFor(profile) {
  if (profile?.restart_delay != null) {
    const configured = Number(profile.restart_delay);
    if (Number.isFinite(configured)) return Math.max(0, Math.min(3600, Math.floor(configured)));
  }
  return parseRestartDelay(profile?.restart_command);
}

export function restartCommandFor(profile) {
  const command = String(profile?.restart_command ?? '').trim() || 'restart';
  if (profile?.restart_delay == null) return command;
  return `${command} ${restartDelayFor(profile)}`.trim();
}

export function parseCountdowns(value) {
  const unique = parseOptionalCountdowns(value);
  return unique.length ? unique : [60, 30, 10];
}

/** Countdown minutes for refresh warnings. Blank disables the warnings. */
export function parseOptionalCountdowns(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[\s,]+/);
  const minutes = raw
    .filter((entry) => String(entry).trim() !== '')
    .map((entry) => Number(entry))
    .filter((entry) => Number.isFinite(entry) && entry > 0 && entry <= 10_080);
  return [...new Set(minutes)].sort((a, b) => b - a);
}

/** HH:MM in the guild timezone. */
export function parseRefreshTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) throw new ValidationError('Use a refresh time like 04:00 (24-hour clock).');
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) throw new ValidationError('That refresh time is not valid. Use 00:00 to 23:59.');
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Parses daily, weekly, or an hour/day interval such as `every 6 hours`. */
export function parseRefreshFrequency(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw || raw === 'daily' || raw === 'every day' || raw === 'day') {
    return { frequency: 'daily', intervalHours: 24 };
  }
  if (raw === 'weekly' || raw === 'every week' || raw === 'week') {
    return { frequency: 'weekly', intervalHours: 168 };
  }
  const hours = /^(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours)?$/.exec(raw);
  if (hours) {
    const number = Number(hours[1]);
    if (number >= 1 && number <= 8760) return { frequency: 'interval', intervalHours: Math.round(number) };
  }
  const days = /^(\d+(?:\.\d+)?)\s*(d|day|days)$/.exec(raw);
  if (days) {
    const number = Number(days[1]) * 24;
    if (number >= 1 && number <= 8760) return { frequency: 'interval', intervalHours: Math.round(number) };
  }
  const every = /^every\s+(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|d|day|days)$/.exec(raw);
  if (every) {
    const unit = every[2].startsWith('d') ? 24 : 1;
    const number = Number(every[1]) * unit;
    if (number >= 1 && number <= 8760) return { frequency: 'interval', intervalHours: Math.round(number) };
  }
  throw new ValidationError('How often must be daily, weekly, or hours such as 12 or every 6 hours.');
}

export function parseWeekday(value) {
  const raw = String(value ?? '').trim().toLowerCase();
  if (!raw) return null;
  const index = WEEKDAY_NAMES.findIndex((name) => name === raw || name.startsWith(raw));
  if (index >= 0) return index;
  const numeric = Number(raw);
  if (Number.isInteger(numeric) && numeric >= 0 && numeric <= 6) return numeric;
  throw new ValidationError('Weekday must be Monday, Tuesday, Wednesday, Thursday, Friday, Saturday or Sunday.');
}

function parseClock(time) {
  const [hour, minute] = parseRefreshTime(time).split(':').map(Number);
  return { hour, minute };
}

/** Next refresh timestamp for daily, weekly or fixed-hour schedules. */
export function nextRefreshAt(profile, now = Date.now(), timeZone = 'UTC') {
  const zone = formatTimeZone(timeZone);
  const frequency = String(profile.refresh_frequency ?? 'daily');
  const intervalHours = Math.max(1, Math.min(8760, Math.trunc(Number(profile.refresh_interval_hours) || 24)));
  const { hour, minute } = parseClock(profile.refresh_time ?? '04:00');
  const today = zonedParts(now, zone);
  const base = { year: today.year, month: today.month, day: today.day };
  if (frequency === 'interval') {
    // Align the interval to the configured clock time: 04:00 every 6 hours
    // means 04:00, 10:00, 16:00 and 22:00 in the guild timezone.
    const anchor = zonedTimeToUtc({ ...base, hour, minute }, zone);
    if (anchor > now) return anchor;
    const step = intervalHours * 3_600_000;
    return anchor + (Math.floor((now - anchor) / step) + 1) * step;
  }
  for (let offset = 0; offset <= 8; offset += 1) {
    const date = offset === 0 ? base : addZonedDays(base, offset);
    if (frequency === 'weekly') {
      const wanted = Number.isInteger(Number(profile.refresh_weekday)) ? Number(profile.refresh_weekday) : 0;
      if (weekdayOf(date) !== wanted) continue;
    }
    const stamp = zonedTimeToUtc({ ...date, hour, minute }, zone);
    if (stamp > now) return stamp;
  }
  return now + 24 * 3_600_000;
}

export function dueRefreshStage(profile, now = Date.now()) {
  const next = Number(profile.next_refresh_at);
  if (!Number.isFinite(next)) return null;
  const left = Math.ceil((next - now) / 60_000);
  if (left <= 0) return null;
  const stages = parseOptionalCountdowns(profile.refresh_countdowns);
  if (!stages.length) return null;
  const announced = new Set(
    String(profile.announced_refresh_stages ?? '')
      .split(',')
      .filter(Boolean)
      .map(Number),
  );
  return stages.find((stage) => left <= stage && !announced.has(stage)) ?? null;
}

export function parseMapRotation(value) {
  if (Array.isArray(value)) return normalizeRotation(value);
  const raw = String(value ?? '').trim();
  if (!raw) return [];

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ValidationError('Map rotation must be a JSON list, e.g. [{"seed":123,"worldsize":3000}].');
  }
  if (!Array.isArray(parsed)) throw new ValidationError('Map rotation must be a JSON list.');
  return normalizeRotation(parsed);
}

function normalizeRotation(entries) {
  return entries
    .map((entry) => ({
      seed: Number(entry?.seed) || 0,
      worldsize: Number(entry?.worldsize) || 0,
      levelurl: entry?.levelurl ? String(entry.levelurl) : null,
    }))
    .filter((entry) => entry.seed > 0 || entry.levelurl);
}

export function nextWipeAt(now, intervalHours) {
  return now + Math.max(1, Number(intervalHours) || 168) * 3_600_000;
}

export function minutesUntil(profile, now = Date.now()) {
  return Math.ceil((Number(profile.next_wipe_at) - now) / 60_000);
}

/** The largest countdown stage that is due and has not been announced yet. */
export function dueStage(profile, now = Date.now()) {
  const left = minutesUntil(profile, now);
  if (left <= 0) return null;

  const announced = new Set(
    String(profile.announced_stages ?? '')
      .split(',')
      .filter(Boolean)
      .map(Number),
  );
  return parseCountdowns(profile.countdowns).find((stage) => left <= stage && !announced.has(stage)) ?? null;
}

/** Pure plan: which RCON commands run and which map entry is used. */
export function planWipe(profile) {
  const rotation = parseMapRotation(profile.map_rotation);
  const index = rotation.length ? (Number(profile.rotation_index) || 0) % rotation.length : 0;
  const map = rotation.length ? rotation[index] : null;
  const commands = [];

  if (Number(profile.rotate_map) && map) {
    if (map.seed) commands.push(`server.seed ${map.seed}`);
    if (map.worldsize) commands.push(`server.worldsize ${map.worldsize}`);
    if (map.levelurl) commands.push(`server.levelurl ${map.levelurl}`);
  }
  if (Number(profile.auto_restart)) commands.push(restartCommandFor(profile));

  return {
    map,
    commands,
    nextIndex: rotation.length ? (index + 1) % rotation.length : 0,
  };
}

function messageVars(profile, server, minutes = 0) {
  return {
    server: server?.label ?? profile.server_id,
    wipe: WIPE_TYPES[profile.wipe_type] ?? WIPE_TYPES.bp,
    minutes: String(Math.max(0, Math.round(Number(minutes) || 0))),
    time: new Date(Number(profile.next_wipe_at)).toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
  };
}

function refreshMessageVars(profile, server, minutes = 0, now = Date.now()) {
  const target = Number(profile.next_refresh_at) || now;
  return {
    server: server?.label ?? profile.server_id,
    wipe: 'server refresh',
    minutes: String(Math.max(0, Math.round(Number(minutes) || 0))),
    time: new Date(target).toISOString().replace('T', ' ').slice(0, 16) + ' UTC',
  };
}

function guildZone(guildId) {
  try {
    return formatTimeZone(getGuildSettings(guildId).announcements?.timezone);
  } catch {
    return 'UTC';
  }
}

function wipeChannelId(profile) {
  if (profile.channel_id) return profile.channel_id;
  try {
    return getGuildSettings(profile.guild_id).channels?.broadcasts ?? null;
  } catch {
    return null;
  }
}

async function sendPayload(client, channelId, payload) {
  if (!channelId) return false;
  try {
    const channel = await client?.channels?.fetch?.(channelId);
    if (!channel?.send) return false;
    await channel.send(payload);
    return true;
  } catch (error) {
    log.warn(`Cannot post wipe message to ${channelId}`, error);
    return false;
  }
}

function countdownEmbed(profile, stage, server) {
  return buildEmbed({
    title: `🧨 Wipe in ${stage} minutes`,
    color: stage <= 10 ? COLORS.danger : COLORS.warning,
    description: `**${profile.name}** — ${WIPE_TYPES[profile.wipe_type] ?? profile.wipe_type}`,
    fields: [
      { name: 'Server', value: server ? `**${server.label}**` : `\`${profile.server_id}\``, inline: true },
      { name: 'Wipe at', value: `<t:${Math.floor(profile.next_wipe_at / 1000)}:F>`, inline: true },
      {
        name: 'What happens',
        value: [
          Number(profile.auto_restart) ? 'Server restart' : null,
          Number(profile.rotate_map) && parseMapRotation(profile.map_rotation).length ? 'Map rotation' : null,
        ]
          .filter(Boolean)
          .join(' · ') || 'Announcement only',
      },
    ],
    footer: 'AstroBot wipe controller',
  });
}

/**
 * Posts one warning. The first, second and third due stages use the matching
 * custom message; extra stages reuse the third. Discord gets markdown, the game
 * gets `global.say "…"`.
 */
/** The next countdown moments that are still in the future. */
export function nextCountdownTimes(profile, now = Date.now(), count = 3) {
  const next = Number(profile.next_wipe_at);
  return parseCountdowns(profile.countdowns)
    .map((stage) => ({ stage, at: next - stage * 60_000 }))
    .filter((entry) => entry.at > now)
    .sort((a, b) => a.at - b.at)
    .slice(0, count);
}

/** Read-only plan for the Dry run button. */
export function wipePreview(profile, now = Date.now()) {
  return {
    commands: Number(profile.is_test) ? [] : planWipe(profile).commands,
    stages: nextCountdownTimes(profile, now),
    test: Boolean(Number(profile.is_test)),
  };
}

async function postCountdown(profile, stage, now, client, rconManager) {
  const server = getServer(profile.server_id);
  const announced = new Set(
    String(profile.announced_stages ?? '')
      .split(',')
      .filter(Boolean)
      .map(Number),
  );
  // A test profile never posts a countdown, in Discord or in game. The stage
  // is still marked so the tick does not retry it every minute.
  if (Number(profile.is_test)) {
    announced.add(stage);
    updateWipeProfile(profile.id, { announced_stages: [...announced].sort((a, b) => b - a).join(',') });
    return true;
  }

  const messages = parseWipeMessages(profile.wipe_messages);
  const stages = parseCountdowns(profile.countdowns);
  const key = ['first', 'second', 'third'][Math.min(Math.max(0, stages.indexOf(stage)), 2)];
  const vars = messageVars(profile, server, stage);
  let content = renderWipeMessage(messages[key], vars, 'discord');
  const finalStage = stages[stages.length - 1];
  const isFinal = stage === finalStage;

  const channelId = isFinal && profile.final_channel_id ? profile.final_channel_id : wipeChannelId(profile);
  const allowed = { parse: [] };
  if (isFinal && profile.ping_role_id) {
    content = `<@&${profile.ping_role_id}> ${content}`;
    allowed.roles = [String(profile.ping_role_id)];
  }

  // Discord off means no post at all, including the embed fallback.
  if (Number(profile.announce_in_discord ?? 1)) {
    if (!Number(profile.widget)) {
      let sent = await sendPayload(client, channelId, { content, allowedMentions: allowed });
      if (!sent) sent = await sendPayload(client, channelId, { content, allowedMentions: allowed });
      if (!sent) {
        // A missing channel should not hide the warning from the panel; the embed
        // path is also the fallback when a custom message is empty.
        await sendPayload(client, channelId, {
          embeds: [countdownEmbed(profile, stage, server)],
          allowedMentions: allowed,
        });
      }
    }

    // One widget message stays pinned and is edited at each stage.
    if (Number(profile.widget) && channelId) {
      try {
        const channel = await client?.channels?.fetch?.(channelId);
        if (channel) {
          if (profile.widget_message_id && profile.widget_channel_id === String(channelId)) {
            const message = await channel.messages.fetch(profile.widget_message_id);
            await message.edit({ content, allowedMentions: allowed });
          } else {
            const message = await channel.send({ content, allowedMentions: allowed });
            updateWipeProfile(profile.id, { widget_channel_id: String(channelId), widget_message_id: message.id });
            await message.pin().catch(() => {});
          }
        }
      } catch (error) {
        log.warn(`Countdown widget update failed for ${profile.id}`, error);
      }
    }
  }

  if (Number(profile.announce_in_game) && !Number(profile.is_test)) {
    const connection = rconManager?.connections?.get?.(profile.server_id);
    if (connection?.connected) {
      const command = gameSayCommand(renderWipeMessage(messages[key], vars, 'game'));
      if (command) {
        try {
          await connection.send(command);
        } catch (error) {
          await connection.send(command).catch((retryError) =>
            log.warn(`In-game wipe warning failed for ${profile.id}`, retryError),
          );
        }
      }
    }
  }

  announced.add(stage);
  updateWipeProfile(profile.id, { announced_stages: [...announced].sort((a, b) => b - a).join(',') });
  return true;
}

async function postRefreshCountdown(profile, stage, now, client, rconManager) {
  const announced = new Set(
    String(profile.announced_refresh_stages ?? '')
      .split(',')
      .filter(Boolean)
      .map(Number),
  );
  if (Number(profile.is_test)) {
    announced.add(stage);
    updateWipeProfile(profile.id, {
      announced_refresh_stages: [...announced].sort((a, b) => b - a).join(','),
    });
    return true;
  }

  const messages = parseRefreshMessages(profile.refresh_messages);
  const stages = parseOptionalCountdowns(profile.refresh_countdowns);
  const key = ['first', 'second', 'third'][Math.min(Math.max(0, stages.indexOf(stage)), 2)];
  const server = getServer(profile.server_id);
  const vars = refreshMessageVars(profile, server, stage, now);
  let content = renderWipeMessage(messages[key], vars, 'discord');
  const finalStage = stages[stages.length - 1];
  const isFinal = stage === finalStage;
  const channelId = isFinal && profile.final_channel_id ? profile.final_channel_id : wipeChannelId(profile);
  const allowed = { parse: [] };
  if (isFinal && profile.ping_role_id) {
    content = `<@&${profile.ping_role_id}> ${content}`;
    allowed.roles = [String(profile.ping_role_id)];
  }

  if (Number(profile.announce_in_discord ?? 1)) {
    await sendPayload(client, channelId, { content, allowedMentions: allowed });
  }

  if (Number(profile.announce_in_game) && !Number(profile.is_test)) {
    const connection = rconManager?.connections?.get?.(profile.server_id);
    if (connection?.connected) {
      const command = gameSayCommand(renderWipeMessage(messages[key], vars, 'game'));
      if (command) await connection.send(command).catch(() => null);
    }
  }

  announced.add(stage);
  updateWipeProfile(profile.id, {
    announced_refresh_stages: [...announced].sort((a, b) => b - a).join(','),
  });
  return true;
}

/** One optional live countdown message for the next wipe or refresh. */
async function syncCountdownTimer(profile, kind, now, client) {
  const isRefresh = kind === 'refresh';
  const enabled = isRefresh
    ? Boolean(Number(profile.refresh_enabled) && Number(profile.refresh_timer))
    : Boolean(Number(profile.timer));
  if (!enabled || Number(profile.is_test)) return false;
  const targetAt = Number(isRefresh ? profile.next_refresh_at : profile.next_wipe_at);
  if (!Number.isFinite(targetAt) || targetAt <= now) return false;
  const channelId = wipeChannelId(profile);
  if (!channelId) return false;

  const channel = await client?.channels?.fetch?.(channelId).catch(() => null);
  if (!channel) return false;
  const fields = isRefresh
    ? { channel: 'refresh_timer_channel_id', message: 'refresh_timer_message_id' }
    : { channel: 'timer_channel_id', message: 'timer_message_id' };
  const payload = {
    embeds: [
      buildEmbed({
        title: isRefresh ? 'Server refresh countdown' : 'Wipe countdown',
        color: COLORS.brand,
        description: [
          `**${profile.name}**`,
          `<t:${Math.floor(targetAt / 1000)}:R> · <t:${Math.floor(targetAt / 1000)}:F>`,
          isRefresh ? 'The server restarts when this reaches zero.' : `${WIPE_TYPES[profile.wipe_type] ?? profile.wipe_type} starts when this reaches zero.`,
        ].join('\n'),
        footer: 'Live countdown timer',
      }),
    ],
    allowedMentions: { parse: [] },
  };

  try {
    if (profile[fields.message] && String(profile[fields.channel] ?? '') === String(channelId)) {
      const message = await channel.messages?.fetch?.(profile[fields.message]);
      if (message?.edit) {
        await message.edit(payload);
        return true;
      }
    }
    const message = await channel.send?.(payload);
    if (!message?.id) return false;
    updateWipeProfile(profile.id, { [fields.channel]: String(channelId), [fields.message]: String(message.id) });
    await message.pin?.().catch?.(() => null);
    return true;
  } catch (error) {
    log.warn(`Countdown timer update failed for ${profile.id}: ${error.message}`);
    return false;
  }
}

const REFRESH_RETRY_MS = 5 * 60_000;

/** Runs a scheduled server refresh: a restart without a wipe or coordinate reset. */
export async function executeRefresh(profile, { client, rconManager, now = Date.now() } = {}) {
  const test = Boolean(Number(profile.is_test));
  const command = String(profile.refresh_command ?? '').trim() || restartCommandFor(profile);
  const commands = test ? [] : [command];
  const connection = rconManager?.connections?.get?.(profile.server_id);
  const errors = [];

  for (const sent of commands) {
    try {
      if (!connection?.connected) throw new Error('RCON offline');
      await connection.send(sent);
    } catch (error) {
      errors.push(`${sent}: ${error.message}`);
    }
  }

  const zone = guildZone(profile.guild_id);
  const failed = errors.length > 0;
  // A failed refresh retries in five minutes instead of silently skipping a day.
  const next = failed ? now + REFRESH_RETRY_MS : nextRefreshAt(profile, now, zone);
  const awaitingOnline = !test && !failed;
  const delay = parseRestartDelay(command);
  const onlineAfter = awaitingOnline ? now + delay * 1000 + 10_000 : null;

  updateWipeProfile(profile.id, {
    ...(failed ? {} : { last_refresh_at: now }),
    next_refresh_at: next,
    announced_refresh_stages: '',
    refresh_awaiting_online: awaitingOnline ? 1 : 0,
    refresh_online_after: onlineAfter,
    refresh_online_announced_at: null,
  });

  const server = getServer(profile.server_id);
  const commandText = commands.length ? commands.map((entry) => `\`${entry}\``).join(' · ') : test ? 'Test profile: none' : 'None';
  const embed = buildEmbed({
    title: test ? 'Test refresh (no commands sent)' : 'Server refresh started',
    color: errors.length ? COLORS.warning : COLORS.success,
    description: `**${profile.name}** — ${server?.label ?? profile.server_id}`,
    fields: [
      { name: 'Next refresh', value: `<t:${Math.floor(next / 1000)}:F>`, inline: true },
      { name: 'Command', value: commandText, inline: true },
      { name: 'Back online', value: awaitingOnline ? 'Waiting for the server to reconnect' : 'Not waiting', inline: true },
      ...(errors.length ? [{ name: 'Warnings', value: errors.slice(0, 5).join('\n').slice(0, 1024) }] : []),
    ],
    footer: 'AstroBot refresh controller',
  });
  await sendPayload(client, wipeChannelId(profile), { embeds: [embed], allowedMentions: { parse: [] } });
  return { commands, errors, next, awaitingOnline, test };
}

/** Runs the wipe: rotation commands, restart, summary and reschedule. */
export async function executeWipe(profile, { client, rconManager, now = Date.now() } = {}) {
  const plan = planWipe(profile);
  const test = Boolean(Number(profile.is_test));
  // A test profile never sends RCON commands or restarts the server.
  const commands = test ? [] : plan.commands;
  const connection = rconManager?.connections?.get?.(profile.server_id);
  const errors = [];

  for (const command of commands) {
    try {
      if (!connection?.connected) throw new Error('RCON offline');
      await connection.send(command);
    } catch (error) {
      errors.push(`${command}: ${error.message}`);
    }
  }

  const commandFailed = errors.length > 0;
  // Only an accepted real wipe changes the map. Offline or refused commands
  // must not destroy saved coordinates, and a test run never touches data.
  const wipeExecuted = !test && commands.length > 0 && !commandFailed;
  let reset = null;
  if (wipeExecuted) {
    try {
      reset = await resetWipeCoordinateData({ guildId: profile.guild_id });
      if (reset?.errors?.length) {
        for (const message of reset.errors) errors.push(`reset ${message}`);
      }
    } catch (error) {
      errors.push(`reset: ${error.message}`);
      log.warn(`Saved map coordinates were not reset for ${profile.id}: ${error.message}`);
    }
  }

  // An imported schedule wins over the fixed interval. Drop used dates and
  // take the next one that is still in the future. A failed real run retries
  // in five minutes and keeps the schedule and rotation untouched.
  let schedule = [];
  let next;
  if (commandFailed && !test) {
    try {
      schedule = JSON.parse(profile.schedule ?? '[]');
    } catch {
      schedule = [];
    }
    next = now + REFRESH_RETRY_MS;
  } else {
    const usedThrough = Math.max(now, Number(profile.next_wipe_at) || 0);
    try {
      schedule = JSON.parse(profile.schedule ?? '[]').filter((entry) => Number(entry) > usedThrough);
    } catch {
      schedule = [];
    }
    schedule.sort((a, b) => a - b);
    next = schedule.length ? Number(schedule[0]) : nextWipeAt(now, profile.interval_hours);
  }
  const restartCommand = restartCommandFor(profile);
  const restartFailed = errors.some((entry) => entry.startsWith(`${restartCommand}:`));
  const awaitingOnline = !test && !commandFailed && Number(profile.auto_restart) && !restartFailed;
  const onlineAfter = awaitingOnline ? now + restartDelayFor(profile) * 1000 + 10_000 : null;

  const refreshEnabled = Boolean(Number(profile.refresh_enabled));
  const refreshDue = refreshEnabled && Number(profile.next_refresh_at ?? 0) <= now + 30 * 60_000;
  updateWipeProfile(profile.id, {
    ...(commandFailed && !test ? {} : { last_wipe_at: now }),
    next_wipe_at: next,
    announced_stages: commandFailed && !test ? String(profile.announced_stages ?? '') : '',
    ...(commandFailed && !test ? {} : { rotation_index: plan.nextIndex }),
    awaiting_online: awaitingOnline ? 1 : 0,
    online_after: onlineAfter,
    online_announced_at: null,
    schedule: JSON.stringify(schedule),
    ...(refreshDue && !(commandFailed && !test)
      ? {
          next_refresh_at: nextRefreshAt(profile, now, guildZone(profile.guild_id)),
          announced_refresh_stages: '',
          refresh_awaiting_online: 0,
          refresh_online_after: null,
        }
      : {}),
  });

  if (!test && !(commandFailed && !test) && plan.map && (plan.map.worldsize || plan.map.seed)) {
    try {
      saveGuildMapInfo({ guildId: profile.guild_id, worldSize: plan.map.worldsize, seed: plan.map.seed, now });
    } catch (error) {
      log.warn(`Saved rotated map info failed for ${profile.id}: ${error.message}`);
    }
  }

  const board = topPlayers(profile.guild_id, 'astro_score', 5);
  // A test run must not appear in the public wipe history.
  if (!test && !(commandFailed && !test)) recordWipeSnapshot({
    guildId: profile.guild_id,
    label: profile.name,
    wipedAt: now,
    topPlayers: board.map((row) => ({ userId: row.user_id, score: row.astro_score })),
    topClan: listTeams(profile.guild_id, 1)[0] ?? null,
    topScore: board[0]?.astro_score ?? 0,
  });

  const server = getServer(profile.server_id);
  const embed = buildEmbed({
    title: test ? '🧪 Test wipe (no commands sent)' : '✅ Wipe executed',
    color: errors.length ? COLORS.warning : COLORS.success,
    description: `**${profile.name}** — ${WIPE_TYPES[profile.wipe_type] ?? profile.wipe_type}`,
    fields: [
      { name: 'Server', value: server ? `**${server.label}**` : `\`${profile.server_id}\``, inline: true },
      { name: 'Next wipe', value: `<t:${Math.floor(next / 1000)}:F>`, inline: true },
      { name: 'Back online', value: awaitingOnline ? 'Waiting for the server to reconnect' : 'Restart disabled', inline: true },
      {
        name: 'Map',
        value: plan.map
          ? [
              plan.map.seed ? `seed **${plan.map.seed}**` : null,
              plan.map.worldsize ? `size **${plan.map.worldsize}**` : null,
              plan.map.levelurl ? `\`${plan.map.levelurl}\`` : null,
            ]
              .filter(Boolean)
              .join(' · ')
          : 'Rotation off',
        inline: true,
      },
      { name: 'Commands sent', value: commands.length ? `\`${commands.join('` · `')}\`` : test ? 'Test profile: none' : 'None', inline: false },
      ...(reset?.total
        ? [
            {
              name: 'Saved coordinates reset',
              value: Object.entries(reset.cleared)
                .map(([label, count]) => `${count} ${label}`)
                .join(' · ')
                .slice(0, 1024),
              inline: false,
            },
          ]
        : []),
      ...(errors.length ? [{ name: 'Warnings', value: errors.slice(0, 5).join('\n').slice(0, 1024), inline: false }] : []),
    ],
    footer: 'AstroBot wipe controller',
  });

  await sendPayload(client, wipeChannelId(profile), { embeds: [embed], allowedMentions: { parse: [] } });
  if (wipeExecuted) {
    await sendPayload(client, wipeChannelId(profile), {
      embeds: [buildWipeRecapEmbed(profile.guild_id, { now })],
      allowedMentions: { parse: [] },
    });
  }
  return { commands, errors, next, awaitingOnline, test, reset };
}

/**
 * Called when RCON reconnects. Posts the configured back-online message once
 * the restart delay has elapsed, then clears the pending flag.
 */
export async function announceServerOnline({ connection, client, now = Date.now() } = {}) {
  if (!connection?.serverId) return 0;
  const profiles = listWipeProfilesAwaitingOnline(connection.serverId, now);
  for (const profile of profiles) {
    const server = getServer(profile.server_id);
    const messages = parseWipeMessages(profile.wipe_messages);
    const vars = messageVars(profile, server, 0);
    const content = renderWipeMessage(messages.online, vars, 'discord');

    await sendPayload(client, wipeChannelId(profile), {
      content,
      allowedMentions: { parse: [] },
    });

    if (Number(profile.announce_in_game) && connection.connected) {
      const command = gameSayCommand(renderWipeMessage(messages.online, vars, 'game'));
      if (command) await connection.send(command).catch((error) => log.warn(`In-game online message failed for ${profile.id}`, error));
    }

    updateWipeProfile(profile.id, { awaiting_online: 0, online_announced_at: now });
    log.info(`Announced ${server?.label ?? profile.server_id} back online after ${profile.name}.`);
  }

  const refreshProfiles = listWipeProfilesAwaitingRefreshOnline(connection.serverId, now);
  for (const profile of refreshProfiles) {
    const server = getServer(profile.server_id);
    const messages = parseRefreshMessages(profile.refresh_messages);
    const vars = refreshMessageVars(profile, server, 0, now);
    const content = renderWipeMessage(messages.online, vars, 'discord');
    await sendPayload(client, wipeChannelId(profile), {
      content,
      allowedMentions: { parse: [] },
    });
    if (Number(profile.announce_in_game) && connection.connected) {
      const command = gameSayCommand(renderWipeMessage(messages.online, vars, 'game'));
      if (command) await connection.send(command).catch((error) => log.warn(`In-game refresh online message failed for ${profile.id}`, error));
    }
    updateWipeProfile(profile.id, { refresh_awaiting_online: 0, refresh_online_announced_at: now });
    log.info(`Announced ${server?.label ?? profile.server_id} back online after ${profile.name} refresh.`);
  }
  return profiles.length + refreshProfiles.length;
}

/** Called on a timer: announces due countdowns, executes due wipes and catches reconnects. */
let wipeTickRunning = false;

export async function tickWipes({ client, rconManager, now = Date.now() } = {}) {
  if (wipeTickRunning) return;
  wipeTickRunning = true;
  try {
    await runWipeTick({ client, rconManager, now });
  } finally {
    wipeTickRunning = false;
  }
}

async function runWipeTick({ client, rconManager, now = Date.now() } = {}) {
  for (const profile of listAllWipeProfiles()) {
    try {
      if (Number(profile.next_wipe_at) <= now) {
        await executeWipe(profile, { client, rconManager, now });
        continue;
      }

      if (Number(profile.refresh_enabled)) {
        if (!profile.next_refresh_at) {
          updateWipeProfile(profile.id, {
            next_refresh_at: nextRefreshAt(profile, now, guildZone(profile.guild_id)),
          });
        } else if (Number(profile.next_refresh_at) <= now) {
          await executeRefresh(profile, { client, rconManager, now });
        } else {
          const refreshStage = dueRefreshStage(profile, now);
          if (refreshStage) await postRefreshCountdown(profile, refreshStage, now, client, rconManager);
        }
      }

      const stage = dueStage(profile, now);
      if (stage) await postCountdown(profile, stage, now, client, rconManager);

      const fresh = listAllWipeProfiles().find((entry) => entry.id === profile.id);
      if (fresh) {
        await syncCountdownTimer(fresh, 'wipe', now, client);
        await syncCountdownTimer(fresh, 'refresh', now, client);
      }
    } catch (error) {
      log.warn(`Wipe tick failed for ${profile.id}`, error);
    }
  }

  // A reconnect event normally handles this, but the timer catches a connection
  // that was already healthy before the restart delay elapsed.
  for (const profile of listAllWipeProfilesAwaitingOnline(now)) {
    const connection = rconManager?.connections?.get?.(profile.server_id);
    if (connection?.connected) {
      await announceServerOnline({ connection, client, now }).catch((error) => log.warn(`Wipe online check failed for ${profile.id}`, error));
    }
  }
  for (const profile of listAllWipeProfilesAwaitingRefreshOnline(now)) {
    const connection = rconManager?.connections?.get?.(profile.server_id);
    if (connection?.connected) {
      await announceServerOnline({ connection, client, now }).catch((error) => log.warn(`Refresh online check failed for ${profile.id}`, error));
    }
  }
}

export { listWipeProfiles };
