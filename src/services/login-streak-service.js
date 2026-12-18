import { getDb, transaction } from '../db/index.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import {
  claimLoginStreakReminder,
  hasLoginStreakReminder,
  claimLoginStreakReward,
  getLoginStreakReward,
  listAlertableLoginStreakRewards,
  listPendingLoginStreakRewards,
  markLoginStreakRewardAlerted,
  recordLoginStreakDelivery,
} from '../db/repositories/login-streak.js';
import { openDelivery, closeDelivery } from './delivery-log.js';
import { sendStaffAlert } from './staff-alerts.js';
import { buildEmbed } from '../ui/embeds.js';
import { COLORS } from '../config/constants.js';
import { credit } from './economy-service.js';
import { provideKit } from './kit-service.js';
import { awardBadge } from './badge-service.js';
import { claimRewardDeliveryKey } from '../db/repositories/reward-delivery.js';
import { createLogger } from '../core/logger.js';

const log = createLogger('login-streak');

/**
 * Login streak from real time on the server.
 *
 * A day counts when a linked player spent at least `minutesPerDay` on a
 * connected server that day. The minutes come from the join and leave sessions
 * the RCON reader already stores, so nothing is guessed and no new tracking
 * loop is needed. Days start at the reset hour the owner sets, in UTC.
 *
 * Milestones are 7, 14 and 30 days by default. Each one pays what the server
 * owner set: a currency amount, a kit, a Discord role and a badge.
 */

const DAY_MS = 86_400_000;
const MAX_DAYS = 60;
const MAX_AMOUNT = 100_000_000;

const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.trunc(Number(value) || 0)));

export const LOGIN_STREAK_PRESETS = Object.freeze([7, 14, 30]);

/**
 * The streak day that holds this time. The reset hour moves the day boundary
 * and the offset moves it to the server's own clock. Defaults are plain UTC.
 */
export function dayKey(at, resetHour = 0, offsetMinutes = 0) {
  const shifted =
    Number(at) + clamp(offsetMinutes, -720, 840) * 60_000 - clamp(resetHour, 0, 23) * 3_600_000;
  return new Date(shifted).toISOString().slice(0, 10);
}

function dayStart(key, resetHour = 0, offsetMinutes = 0) {
  return (
    Date.parse(`${key}T00:00:00.000Z`) +
    clamp(resetHour, 0, 23) * 3_600_000 -
    clamp(offsetMinutes, -720, 840) * 60_000
  );
}

/** The moment the next streak day starts. */
export function nextDayStart(now = Date.now(), config = {}) {
  const resetHour = config.resetHour ?? 0;
  const offsetMinutes = config.utcOffsetMinutes ?? 0;
  const key = dayKey(now, resetHour, offsetMinutes);
  return dayStart(key, resetHour, offsetMinutes) + DAY_MS;
}

/** One milestone, cleaned. A bad field falls back to "nothing". */
export function normalizeLoginMilestone(entry) {
  // A milestone without a real day count is dropped by the caller.
  const raw = Math.trunc(Number(entry?.days));
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(365, raw) : 0;
  return {
    days,
    currency: entry?.currency ? String(entry.currency).slice(0, 40) : null,
    amount: clamp(entry?.amount, 0, MAX_AMOUNT),
    kit: entry?.kit ? String(entry.kit).slice(0, 60) : null,
    roleId: entry?.roleId ? String(entry.roleId).slice(0, 32) : null,
    badgeId: entry?.badgeId ? String(entry.badgeId).slice(0, 64) : null,
  };
}

/** Milestones sorted by day, one per day, at most six. */
export function normalizeLoginMilestones(list) {
  const rows = (Array.isArray(list) ? list : []).map(normalizeLoginMilestone).filter((entry) => entry.days > 0);
  const seen = new Set();
  const unique = [];
  for (const entry of rows.sort((a, b) => a.days - b.days)) {
    if (seen.has(entry.days)) continue;
    seen.add(entry.days);
    unique.push(entry);
  }
  return unique.slice(0, 6);
}

export function loginStreakConfig(settings) {
  const stored = settings?.streak?.login ?? {};
  const milestones = normalizeLoginMilestones(stored.milestones);
  return {
    enabled: stored.enabled === true,
    minutesPerDay: clamp(stored.minutesPerDay ?? 30, 1, 1440),
    resetHour: clamp(stored.resetHour ?? 0, 0, 23),
    utcOffsetMinutes: clamp(stored.utcOffsetMinutes ?? 0, -720, 840),
    retryAttempts: clamp(stored.retryAttempts ?? 5, 1, 10),
    retryEveryMinutes: clamp(stored.retryEveryMinutes ?? 5, 1, 60),
    remindersEnabled: stored.remindersEnabled !== false,
    milestones: milestones.length
      ? milestones
      : LOGIN_STREAK_PRESETS.map((days) => normalizeLoginMilestone({ days })),
  };
}

/** Sessions that overlap a time range, for one player. */
function sessionRows(guildId, userId, from, to, now) {
  return getDb()
    .prepare(
      `SELECT started_at, ended_at FROM player_sessions
        WHERE guild_id = ? AND user_id = ?
          AND started_at < ? AND COALESCE(ended_at, ?) > ?`,
    )
    .all(String(guildId), String(userId), Number(to), Number(now), Number(from));
}

/** Minutes inside one day, from rows already loaded. */
function minutesInRange(rows, start, end, now) {
  let ms = 0;
  for (const row of rows) {
    const from = Math.max(Number(row.started_at), start);
    const to = Math.min(Number(row.ended_at ?? now), end);
    if (to > from) ms += to - from;
  }
  return Math.floor(ms / 60_000);
}

/** Minutes on the server for one player on one streak day, from sessions. */
export function minutesOnDay(guildId, userId, key, now = Date.now(), resetHour = 0, offsetMinutes = 0) {
  const start = dayStart(key, resetHour, offsetMinutes);
  const rows = sessionRows(guildId, userId, start, start + DAY_MS, now);
  return minutesInRange(rows, start, start + DAY_MS, now);
}

/** Every minute this player spent on the server, since the first session. */
export function totalSessionMinutes(guildId, userId, now = Date.now()) {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(COALESCE(ended_at, ?) - started_at), 0) AS ms
        FROM player_sessions WHERE guild_id = ? AND user_id = ?`,
    )
    .get(Number(now), String(guildId), String(userId));
  return Math.max(0, Math.floor(Number(row?.ms ?? 0) / 60_000));
}

/**
 * The streak as it stands now. Today counts only when it reached the
 * threshold; a day still in progress does not break the run.
 */
export function loginStreakState(guildId, userId, { now = Date.now(), config = null } = {}) {
  const settings = config ? null : getGuildSettings(guildId);
  const active = config ?? loginStreakConfig(settings);
  const resetHour = active.resetHour ?? 0;
  const offsetMinutes = active.utcOffsetMinutes ?? 0;
  const today = dayKey(now, resetHour, offsetMinutes);
  const days = [];
  let streak = 0;
  let streakStart = null;

  // One query for the whole window, then the days are cut in memory.
  const windowStart = dayStart(today, resetHour, offsetMinutes) - (MAX_DAYS - 1) * DAY_MS;
  const rows = sessionRows(guildId, userId, windowStart, now, now);

  for (let index = 0; index < MAX_DAYS; index += 1) {
    const start = dayStart(today, resetHour, offsetMinutes) - index * DAY_MS;
    const key = dayKey(start, resetHour, offsetMinutes);
    const minutes = minutesInRange(rows, start, start + DAY_MS, now);
    const counted = minutes >= active.minutesPerDay;
    days.push({ day: key, minutes, counted });
    if (counted) {
      streak += 1;
      streakStart = key;
      continue;
    }
    // Today is still in progress: look at yesterday before ending the run.
    if (index === 0) continue;
    break;
  }

  const todayRow = days[0];
  return {
    enabled: active.enabled,
    minutesPerDay: active.minutesPerDay,
    streak,
    streakStart,
    totalMinutes: totalSessionMinutes(guildId, userId, now),
    todayMinutes: todayRow?.minutes ?? 0,
    countedToday: Boolean(todayRow?.counted),
    days,
    nextMilestone: active.milestones.find((entry) => entry.days > streak) ?? null,
  };
}

/** The parts a milestone pays, in a fixed order. */
function milestoneParts(milestone) {
  return [
    milestone.amount > 0 ? 'currency' : null,
    milestone.kit ? 'kit' : null,
    milestone.roleId ? 'role' : null,
    milestone.badgeId ? 'badge' : null,
  ].filter(Boolean);
}

function parseParts(value) {
  try {
    const list = JSON.parse(value ?? '[]');
    return Array.isArray(list) ? list.map(String) : [];
  } catch {
    return [];
  }
}

/**
 * Pays the parts of one milestone that are not done yet. A part that throws is
 * kept in `pending`, so a later retry can pay it. A queued kit is not a
 * failure: the player gets it when the server is online.
 */
async function deliverMilestoneParts({ guildId, userId, milestone, member, delivered = [], streakStart }) {
  const done = new Set(delivered);
  const pending = [];
  // One key per grant part. A retry that finds the key knows the part was paid.
  const partKey = (part) => `login-streak:${guildId}:${userId}:${milestone.days}:${streakStart}:${part}`;
  const attempt = async (part, run) => {
    if (done.has(part)) return;
    try {
      await run();
      done.add(part);
    } catch (error) {
      log.warn(`login streak ${part} failed for ${userId}: ${error.message}`);
      pending.push(part);
    }
  };

  if (milestone.amount > 0) {
    await attempt('currency', () => {
      // The key and the payment commit together. A crash after the payment
      // leaves the key, so the retry skips the part instead of paying again.
      transaction(() => {
        if (!claimRewardDeliveryKey(partKey('currency'))) return;
        credit({
          guildId,
          userId,
          amount: milestone.amount,
          kind: 'daily_login_streak',
          metadata: { milestone: milestone.days, currency: milestone.currency },
        });
      });
    });
  }
  if (milestone.kit) {
    await attempt('kit', async () => {
      // provideKit claims the same key with the inventory item, so a repeated
      // call cannot add a second kit or send the console command twice.
      const result = await provideKit({
        guildId,
        userId,
        kit: { name: milestone.kit, price: 0 },
        dedupeKey: partKey('kit'),
        skipAdminScope: true,
      });
      if (result?.refused) throw new Error('The console refused the kit.');
    });
  }
  if (milestone.roleId && !done.has('role')) {
    if (!member) {
      pending.push('role');
    } else {
      await attempt('role', async () => {
        if (!member.roles.cache.has(milestone.roleId)) await member.roles.add(milestone.roleId);
      });
    }
  }
  if (milestone.badgeId) {
    await attempt('badge', () => {
      awardBadge({ guildId, userId, badgeId: milestone.badgeId });
    });
  }

  return { delivered: [...done], pending };
}

/**
 * Grants every milestone the player has reached in this run. Each grant is
 * claimed first, so a repeated sweep cannot pay twice. A failed part is kept
 * on the row and paid by the retry sweep.
 */
export async function grantLoginStreakRewards({
  guildId,
  userId,
  member = null,
  now = Date.now(),
  config = null,
  state: knownState = null,
}) {
  const active = config ?? loginStreakConfig(getGuildSettings(guildId));
  if (!active.enabled) return { granted: [], state: null };

  // The sweep already read this state; a second read would scan the sessions
  // table again for the same answer.
  const state = knownState ?? loginStreakState(guildId, userId, { now, config: active });
  if (!state.countedToday || !state.streakStart) return { granted: [], state };

  const granted = [];
  for (const milestone of active.milestones) {
    if (state.streak < milestone.days) continue;
    // A role reward needs the member. Without one, wait for a later sweep
    // instead of claiming the milestone and losing the role for good.
    if (milestone.roleId && !member) continue;
    if (
      !claimLoginStreakReward({
        guildId,
        userId,
        milestone: milestone.days,
        streakStart: state.streakStart,
        at: now,
        payload: milestone,
        pending: milestoneParts(milestone),
      })
    ) {
      continue;
    }

    const outcome = await deliverMilestoneParts({ guildId, userId, milestone, member, streakStart: state.streakStart });
    recordLoginStreakDelivery({
      guildId,
      userId,
      milestone: milestone.days,
      streakStart: state.streakStart,
      delivered: outcome.delivered,
      pending: outcome.pending,
      at: now,
    });
    granted.push({ ...milestone, delivered: outcome.delivered, pending: outcome.pending });
  }

  return { granted, state };
}

/** Pays one stored grant row. Returns the outcome, or null for a bad row. */
async function payLoginStreakRow(client, guildId, row, now) {
  let milestone = null;
  try {
    milestone = normalizeLoginMilestone(JSON.parse(row.payload || '{}'));
  } catch {
    milestone = null;
  }
  if (!milestone?.days) {
    // A row without a readable payload cannot be retried. Close it.
    recordLoginStreakDelivery({
      guildId,
      userId: row.user_id,
      milestone: row.milestone,
      streakStart: row.streak_start,
      delivered: parseParts(row.delivered),
      pending: [],
      at: now,
    });
    return null;
  }

  const deliveredParts = parseParts(row.delivered);
  let member = null;
  // A role that was not delivered needs the member, even when the stored
  // pending list lost it (a crash can leave that list behind).
  if (milestone.roleId && !deliveredParts.includes('role')) {
    const guild = client?.guilds?.cache?.get?.(guildId) ?? (await client?.guilds?.fetch?.(guildId).catch(() => null));
    member = await guild?.members?.fetch?.(row.user_id).catch(() => null);
  }

  const outcome = await deliverMilestoneParts({
    guildId,
    userId: row.user_id,
    milestone,
    member,
    delivered: deliveredParts,
    streakStart: row.streak_start,
  });
  recordLoginStreakDelivery({
    guildId,
    userId: row.user_id,
    milestone: row.milestone,
    streakStart: row.streak_start,
    delivered: outcome.delivered,
    pending: outcome.pending,
    at: now,
  });
  return { guildId, userId: row.user_id, milestone: row.milestone, ...outcome };
}

/**
 * Pays the parts that failed on an earlier grant. The wait and the attempt
 * limit come from the server's own settings.
 */
export async function retryLoginStreakGrants(client, { guildId = null, now = Date.now(), limit = 25 } = {}) {
  const guildIds = guildId ? [String(guildId)] : [...(client?.guilds?.cache?.keys?.() ?? [])];
  const results = [];

  for (const id of guildIds) {
    const config = loginStreakConfig(getGuildSettings(id));
    const rows = listPendingLoginStreakRewards(id, {
      now,
      limit,
      maxAttempts: config.retryAttempts,
      retryAfterMs: config.retryEveryMinutes * 60_000,
    });
    for (const row of rows) {
      const result = await payLoginStreakRow(client, id, row, now);
      if (result) results.push(result);
    }
  }

  return results;
}

/**
 * Staff "Pay now": pays one stuck grant at once, without the attempt limit.
 * The payment keys still stop a part from being paid twice.
 */
export async function payStuckLoginStreakGrant(
  client,
  { guildId, userId, milestone, streakStart, now = Date.now() } = {},
) {
  const row = getLoginStreakReward({ guildId, userId, milestone, streakStart });
  if (!row) throw new Error('That grant no longer exists.');
  if (row.completed_at) {
    return { guildId, userId: row.user_id, milestone: row.milestone, delivered: parseParts(row.delivered), pending: [] };
  }
  return payLoginStreakRow(client, String(guildId), row, now);
}

/**
 * Sends one alert to the server's staff log. Without a staff channel, the
 * server owner gets a direct message. Returns true when one of them got it.
 */
async function alertGuildStaff(client, guildId, text) {
  const guild = client?.guilds?.cache?.get?.(guildId) ?? (await client?.guilds?.fetch?.(guildId).catch(() => null));
  if (!guild) return false;

  const settings = getGuildSettings(guildId);
  const staffRoleId = settings?.access?.staffRoleIds?.[0] ?? null;
  const embed = buildEmbed({ title: 'Login streak reward stuck', description: text, color: COLORS.warning });

  const channelId = settings?.channels?.modLog;
  const channel = channelId ? await guild.channels?.fetch?.(channelId).catch(() => null) : null;
  if (channel?.isTextBased?.()) {
    const sent = await channel
      .send({
        content: staffRoleId ? `<@&${staffRoleId}>` : undefined,
        embeds: [embed],
        allowedMentions: { parse: [], roles: staffRoleId ? [staffRoleId] : [] },
      })
      .catch(() => null);
    if (sent) return 'modLog';
  }

  const owner = await guild.fetchOwner?.().catch(() => null);
  const sent = await owner?.send?.({ embeds: [embed] }).catch(() => null);
  return sent ? 'owner' : null;
}

/**
 * Reports grants that used every attempt to the server's own staff. Each grant
 * is reported once, so a quiet sweep cannot repeat the alert every five minutes.
 */
export async function alertStuckLoginStreakGrants(client, { now = Date.now(), limit = 20 } = {}) {
  const candidates = listAlertableLoginStreakRewards(limit * 10);
  if (!candidates.length) return 0;

  const guildIds = new Set(candidates.map((row) => row.guild_id));
  for (const id of client?.guilds?.cache?.keys?.() ?? []) guildIds.add(String(id));

  let reported = 0;
  for (const guildId of guildIds) {
    // Each server sets its own attempt limit, so the test is done here.
    const config = loginStreakConfig(getGuildSettings(guildId));
    const list = candidates
      .filter((row) => row.guild_id === guildId && row.attempts >= config.retryAttempts)
      .slice(0, limit);
    if (!list.length) continue;

    const lines = list
      .slice(0, 10)
      .map((row) => `<@${row.user_id}> · ${row.milestone} days · waiting ${parseParts(row.pending).join(', ')}`);
    if (list.length > lines.length) lines.push(`… +${list.length - lines.length} more`);
    const text =
      `${list.length} reward(s) stopped after ${config.retryAttempts} tries. Check the log, then pay the missing part by hand.\n` +
      lines.join('\n');

    // The server staff are the first target. The bot owner is the last resort,
    // so a server without a staff channel still reports the problem.
    const route =
      (await alertGuildStaff(client, guildId, text)) ||
      ((await sendStaffAlert(client, { kind: 'streakStuck', description: text })) ? 'bot-owner' : null);
    if (!route) continue;

    // The delivery log keeps a trail of the alert next to item and kit gifts.
    const logId = openDelivery({
      guildId,
      userId: 'system',
      kind: 'login_streak_alert',
      target: route,
      command: `Login streak: ${list.length} stuck grant(s)`,
    });
    closeDelivery(logId, 'confirmed', 'sent to staff');

    for (const row of list) {
      markLoginStreakRewardAlerted({
        guildId: row.guild_id,
        userId: row.user_id,
        milestone: row.milestone,
        streakStart: row.streak_start,
        at: now,
      });
    }
    reported += list.length;
  }

  return reported;
}

/**
 * One direct message the day before a milestone. The reminder row is claimed
 * only after the message is sent, so a closed inbox or a failed request can be
 * tried again on the next sweep. Sweeps never overlap, so this cannot send the
 * same reminder twice.
 */
async function remindOneDayBefore(client, guild, config, userId, state, now) {
  if (!config.remindersEnabled) return 0;
  const next = state.nextMilestone;
  if (!next || !state.streakStart || next.days - state.streak !== 1) return 0;
  if (
    hasLoginStreakReminder({
      guildId: guild.id,
      userId,
      milestone: next.days,
      streakStart: state.streakStart,
    })
  ) {
    return 0;
  }

  const user = await client?.users?.fetch?.(userId).catch(() => null);
  const sent = await user
    ?.send({
      embeds: [
        buildEmbed({
          title: 'One day to go',
          description: `You are one day from the **${next.days} day** login streak reward on **${guild.name}**. Come back tomorrow and play ${config.minutesPerDay} min to reach it.`,
          color: COLORS.brand,
          footer: guild.name,
        }),
      ],
    })
    .catch(() => null);
  if (!sent) return 0;

  claimLoginStreakReminder({
    guildId: guild.id,
    userId,
    milestone: next.days,
    streakStart: state.streakStart,
    at: now,
  });
  return next.days;
}

/**
 * Checks every linked player who was on a server today. A member is fetched
 * only when a milestone is reached, so a quiet sweep costs one query per guild.
 */
export async function runLoginStreakSweep(client, { now = Date.now() } = {}) {
  const results = [];
  for (const guild of client?.guilds?.cache?.values?.() ?? []) {
    const config = loginStreakConfig(getGuildSettings(guild.id));
    if (!config.enabled) continue;

    const rows = getDb()
      .prepare(
        `SELECT DISTINCT user_id FROM player_sessions
          WHERE guild_id = ? AND user_id IS NOT NULL AND COALESCE(ended_at, ?) >= ?`,
      )
      .all(
        guild.id,
        now,
        dayStart(dayKey(now, config.resetHour, config.utcOffsetMinutes), config.resetHour, config.utcOffsetMinutes),
      );

    for (const row of rows) {
      const state = loginStreakState(guild.id, row.user_id, { now, config });
      if (!state.countedToday) continue;

      const reminded = await remindOneDayBefore(client, guild, config, row.user_id, state, now);
      if (reminded) results.push({ guildId: guild.id, userId: row.user_id, reminder: reminded });

      if (!config.milestones.some((entry) => state.streak >= entry.days)) continue;

      const member = await guild.members.fetch(row.user_id).catch(() => null);
      const result = await grantLoginStreakRewards({ guildId: guild.id, userId: row.user_id, member, now, config, state });
      if (result.granted.length) results.push({ guildId: guild.id, userId: row.user_id, granted: result.granted });
    }
  }
  return results;
}

/** Runs the sweep every few minutes. Never overlaps itself. */
export function startLoginStreakLoop(client, { intervalMs = 5 * 60_000 } = {}) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const granted = await runLoginStreakSweep(client);
      if (granted.length) log.info(`Login streak: ${granted.length} player update(s) (milestone or reminder).`);
      const retried = await retryLoginStreakGrants(client);
      const fixed = retried.filter((entry) => entry.pending.length === 0).length;
      if (fixed) log.info(`Login streak: ${fixed} failed grant(s) paid on retry.`);
      const stuck = await alertStuckLoginStreakGrants(client);
      if (stuck) log.warn(`Login streak: ${stuck} stuck grant(s) reported to staff.`);
    } catch (error) {
      log.error('Login streak sweep failed', error);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
