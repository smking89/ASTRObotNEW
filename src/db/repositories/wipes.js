import { getDb } from '../index.js';
import { uniqueId } from '../../utils/random.js';

/** Per-server wipe schedules. Scoped by guild and server row, never global. */

export function listWipeProfiles(guildId) {
  return getDb()
    .prepare('SELECT * FROM wipe_profiles WHERE guild_id = ? ORDER BY next_wipe_at ASC')
    .all(guildId);
}

export function listAllWipeProfiles() {
  return getDb().prepare('SELECT * FROM wipe_profiles ORDER BY next_wipe_at ASC').all();
}

export function getWipeProfile(id) {
  return getDb().prepare('SELECT * FROM wipe_profiles WHERE id = ?').get(id) ?? null;
}

/** Profiles waiting for their server to finish restarting after a wipe. */
export function listWipeProfilesAwaitingOnline(serverId, now = Date.now()) {
  return getDb()
    .prepare(
      'SELECT * FROM wipe_profiles WHERE server_id = ? AND awaiting_online = 1 AND (online_after IS NULL OR online_after <= ?)',
    )
    .all(serverId, now);
}

export function listAllWipeProfilesAwaitingOnline(now = Date.now()) {
  return getDb()
    .prepare('SELECT * FROM wipe_profiles WHERE awaiting_online = 1 AND (online_after IS NULL OR online_after <= ?)')
    .all(now);
}

/** Profiles waiting for their server to come back after a scheduled refresh. */
export function listWipeProfilesAwaitingRefreshOnline(serverId, now = Date.now()) {
  return getDb()
    .prepare(
      'SELECT * FROM wipe_profiles WHERE server_id = ? AND refresh_awaiting_online = 1 AND (refresh_online_after IS NULL OR refresh_online_after <= ?)',
    )
    .all(serverId, now);
}

export function listAllWipeProfilesAwaitingRefreshOnline(now = Date.now()) {
  return getDb()
    .prepare(
      'SELECT * FROM wipe_profiles WHERE refresh_awaiting_online = 1 AND (refresh_online_after IS NULL OR refresh_online_after <= ?)',
    )
    .all(now);
}

export function createWipeProfile({
  guildId,
  serverId,
  name,
  wipeType = 'bp',
  intervalHours = 168,
  nextWipeAt,
  channelId = null,
  autoRestart = true,
  rotateMap = false,
  mapRotation = [],
  countdowns = [60, 30, 10],
  restartCommand = 'restart 300',
  restartDelay = null,
  wipeMessages = null,
  announceInGame = true,
  announceInDiscord = true,
  isTest = false,
  finalChannelId = null,
  pingRoleId = null,
  widget = false,
  schedule = [],
  refreshEnabled = false,
  refreshFrequency = 'daily',
  refreshIntervalHours = 24,
  refreshTime = '04:00',
  refreshWeekday = null,
  nextRefreshAt = null,
  refreshCountdowns = [15, 5],
  refreshCommand = null,
  refreshMessages = null,
  timer = false,
  refreshTimer = false,
}) {
  const id = uniqueId('wipe');
  getDb()
    .prepare(
      `INSERT INTO wipe_profiles
         (id, guild_id, server_id, name, wipe_type, interval_hours, next_wipe_at, channel_id,
          auto_restart, rotate_map, map_rotation, countdowns, restart_command, restart_delay,
          wipe_messages, announce_in_game, announce_in_discord, is_test, final_channel_id,
          ping_role_id, widget, schedule, created_at,
          refresh_enabled, refresh_frequency, refresh_interval_hours, refresh_time,
          refresh_weekday, next_refresh_at, refresh_countdowns, refresh_command,
          refresh_messages, timer, refresh_timer)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      guildId,
      serverId,
      name,
      wipeType,
      intervalHours,
      nextWipeAt,
      channelId,
      autoRestart ? 1 : 0,
      rotateMap ? 1 : 0,
      JSON.stringify(mapRotation),
      countdowns.join(','),
      restartCommand,
      restartDelay == null ? null : Math.max(0, Math.min(3600, Math.trunc(Number(restartDelay) || 0))),
      wipeMessages == null ? null : JSON.stringify(wipeMessages),
      announceInGame ? 1 : 0,
      announceInDiscord ? 1 : 0,
      isTest ? 1 : 0,
      finalChannelId,
      pingRoleId,
      widget ? 1 : 0,
      JSON.stringify(schedule),
      Date.now(),
      refreshEnabled ? 1 : 0,
      refreshFrequency,
      refreshIntervalHours,
      refreshTime,
      refreshWeekday == null ? null : refreshWeekday,
      nextRefreshAt,
      refreshCountdowns.join(','),
      refreshCommand,
      refreshMessages == null ? null : JSON.stringify(refreshMessages),
      timer ? 1 : 0,
      refreshTimer ? 1 : 0,
    );
  return getWipeProfile(id);
}

const EDITABLE = new Set([
  'name',
  'wipe_type',
  'interval_hours',
  'next_wipe_at',
  'channel_id',
  'auto_restart',
  'rotate_map',
  'map_rotation',
  'countdowns',
  'announced_stages',
  'rotation_index',
  'restart_command',
  'restart_delay',
  'last_wipe_at',
  'wipe_messages',
  'announce_in_game',
  'announce_in_discord',
  'is_test',
  'final_channel_id',
  'ping_role_id',
  'widget',
  'widget_channel_id',
  'widget_message_id',
  'schedule',
  'awaiting_online',
  'online_after',
  'online_announced_at',
  'refresh_enabled',
  'refresh_frequency',
  'refresh_interval_hours',
  'refresh_time',
  'refresh_weekday',
  'next_refresh_at',
  'refresh_countdowns',
  'announced_refresh_stages',
  'refresh_command',
  'refresh_messages',
  'last_refresh_at',
  'refresh_awaiting_online',
  'refresh_online_after',
  'refresh_online_announced_at',
  'timer',
  'timer_channel_id',
  'timer_message_id',
  'refresh_timer',
  'refresh_timer_channel_id',
  'refresh_timer_message_id',
]);

export function updateWipeProfile(id, fields) {
  const entries = Object.entries(fields).filter(([key]) => EDITABLE.has(key));
  if (entries.length === 0) return getWipeProfile(id);

  getDb()
    .prepare(`UPDATE wipe_profiles SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`)
    .run(...entries.map(([, value]) => value), id);
  return getWipeProfile(id);
}

export function deleteWipeProfile(id) {
  return getDb().prepare('DELETE FROM wipe_profiles WHERE id = ?').run(id).changes > 0;
}
