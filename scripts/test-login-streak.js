import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase, closeDatabase, getDb } from '../src/db/index.js';
import { getGuildSettings, saveGuildSettings } from '../src/db/repositories/guilds.js';
import { closeSession, openSession } from '../src/db/repositories/sessions.js';
import {
  claimLoginStreakReminder,
  claimLoginStreakReward,
  countLoginStreakRewards,
  countPendingLoginStreakRewards,
  listStuckLoginStreakRewards,
  markLoginStreakRewardAlerted,
  pruneLoginStreakReminders,
  pruneLoginStreakRewards,
} from '../src/db/repositories/login-streak.js';
import { listBadges } from '../src/services/badge-service.js';
import {
  dayKey,
  grantLoginStreakRewards,
  loginStreakConfig,
  loginStreakState,
  minutesOnDay,
  nextDayStart,
  normalizeLoginMilestones,
  payStuckLoginStreakGrant,
  retryLoginStreakGrants,
  runLoginStreakSweep,
  totalSessionMinutes,
} from '../src/services/login-streak-service.js';
import loginPanel from '../src/panels/login-streak.js';
import loginComponent from '../src/components/login-streak.js';
import claimPanel from '../src/panels/claim.js';
import streakAdminPanel from '../src/panels/streak-admin.js';
import { payloadLimitIssues } from '../src/ui/limits.js';
import { balances } from '../src/services/economy-service.js';
import { provideKit } from '../src/services/kit-service.js';
import { listItems } from '../src/db/repositories/inventory.js';
import {
  claimRewardDeliveryKey,
  hasRewardDeliveryKey,
  pruneRewardDeliveryKeys,
} from '../src/db/repositories/reward-delivery.js';

/**
 * Offline checks for the login streak.
 *
 * Sessions are written with fixed times, so a 7 day streak is exact and no
 * clock wait is needed. Every reward path runs against the in-memory database.
 */

const GUILD = 'login-streak-guild';
const USER = 'login-streak-user';
const NOW = Date.parse('2026-12-13T12:00:00.000Z');
const DAY = 86_400_000;

/** One closed session of `minutes` on the UTC day `offset` days before NOW. */
function playDay(guildId, userId, gamertag, offset, minutes) {
  const start = Date.parse(`${dayKey(NOW - offset * DAY)}T10:00:00.000Z`);
  openSession({ guildId, serverId: 'srv-login', gamertag, userId, startedAt: start });
  closeSession({ guildId, gamertag, endedAt: start + minutes * 60_000 });
}

export async function testLoginStreak() {
  let checks = 0;
  const ok = (value, message) => {
    assert.ok(value, message);
    checks += 1;
  };
  const is = (actual, expected, message) => {
    assert.deepEqual(actual, expected, message);
    checks += 1;
  };

  initDatabase({ path: ':memory:' });

  const settings = getGuildSettings(GUILD);
  const badge = listBadges(GUILD)[0];
  saveGuildSettings(
    GUILD,
    {
      streak: {
        ...settings.streak,
        login: {
          enabled: true,
          minutesPerDay: 30,
          retryAttempts: 5,
          retryEveryMinutes: 1,
          milestones: [
            { days: 7, currency: 'coins', amount: 500, kit: 'Starter', roleId: 'role-1', badgeId: badge.id },
            { days: 14, currency: 'coins', amount: 1_000, kit: null, roleId: null, badgeId: null },
            { days: 30, currency: 'coins', amount: 2_500, kit: null, roleId: null, badgeId: null },
          ],
        },
      },
    },
    { actorId: 'admin' },
  );

  const config = loginStreakConfig(getGuildSettings(GUILD));
  ok(config.enabled, 'the login streak is not on');
  is(config.minutesPerDay, 30, 'the minutes per day are wrong');
  is(config.milestones.map((entry) => entry.days), [7, 14, 30], 'the milestone presets are wrong');
  is(config.retryAttempts, 5, 'the retry count is wrong');
  is(config.retryEveryMinutes, 1, 'the retry window is wrong');
  ok(config.remindersEnabled, 'reminders are off by default');

  // --- minutes and streak ------------------------------------------------
  for (let offset = 0; offset < 7; offset += 1) playDay(GUILD, USER, 'LoginPlayer', offset, 60);
  is(minutesOnDay(GUILD, USER, dayKey(NOW), NOW), 60, 'the day minutes are wrong');

  const state = loginStreakState(GUILD, USER, { now: NOW, config });
  is(state.streak, 7, 'seven days on the server did not make a 7 day streak');
  ok(state.countedToday, 'today did not count');
  is(state.totalMinutes, 420, 'the total playtime is wrong');
  is(totalSessionMinutes(GUILD, USER, NOW), 420, 'the total playtime helper is wrong');
  ok(nextDayStart(NOW, config) > NOW, 'the next day start is not in the future');
  is(nextDayStart(NOW, config) - NOW, 12 * 3_600_000, 'the next day start is wrong');
  is(state.streakStart, dayKey(NOW - 6 * DAY), 'the streak start day is wrong');
  is(state.nextMilestone?.days, 14, 'the next milestone is wrong');

  // A day below the time limit does not count, and today is still in progress.
  playDay(GUILD, 'short-user', 'ShortPlayer', 0, 20);
  const short = loginStreakState(GUILD, 'short-user', { now: NOW, config });
  is(short.streak, 0, 'a short day counted as a login');
  ok(!short.countedToday, 'a short day marked today as counted');
  is(short.todayMinutes, 20, 'the short day minutes are wrong');

  // A missed day ends the run.
  playDay(GUILD, 'gap-user', 'GapPlayer', 0, 60);
  playDay(GUILD, 'gap-user', 'GapPlayer', 1, 60);
  playDay(GUILD, 'gap-user', 'GapPlayer', 3, 60);
  const gap = loginStreakState(GUILD, 'gap-user', { now: NOW, config });
  is(gap.streak, 2, 'a missed day did not end the streak');

  // --- milestone grant ---------------------------------------------------
  const member = { roles: { cache: { has: () => false }, add: async () => {} } };
  const first = await grantLoginStreakRewards({ guildId: GUILD, userId: USER, member, now: NOW, config });
  is(first.granted.length, 1, 'the 7 day reward was not granted');
  is(first.granted[0].days, 7, 'the wrong milestone was granted');
  ok(first.granted[0].delivered.includes('currency'), 'the currency reward was not delivered');
  ok(first.granted[0].delivered.includes('role'), 'the role reward was not delivered');
  ok(first.granted[0].delivered.includes('badge'), 'the badge reward was not delivered');
  is(countLoginStreakRewards(GUILD), 1, 'the grant was not stored');

  const again = await grantLoginStreakRewards({ guildId: GUILD, userId: USER, member, now: NOW, config });
  is(again.granted.length, 0, 'the same milestone paid twice');
  is(countLoginStreakRewards(GUILD), 1, 'a repeated grant wrote a second row');

  // A player below the first milestone gets nothing.
  const none = await grantLoginStreakRewards({ guildId: GUILD, userId: 'gap-user', member, now: NOW, config });
  is(none.granted.length, 0, 'a short streak paid a reward');

  // A role reward waits for the member instead of claiming without one.
  for (let offset = 0; offset < 7; offset += 1) playDay(GUILD, 'role-user', 'RolePlayer', offset, 60);
  const beforeRole = countLoginStreakRewards(GUILD);
  const noMember = await grantLoginStreakRewards({ guildId: GUILD, userId: 'role-user', member: null, now: NOW, config });
  is(noMember.granted.length, 0, 'a role reward was claimed without the member');
  is(countLoginStreakRewards(GUILD), beforeRole, 'a role reward without a member wrote a row');
  const withMember = await grantLoginStreakRewards({ guildId: GUILD, userId: 'role-user', member, now: NOW, config });
  is(withMember.granted.length, 1, 'the role reward did not pay once the member was known');

  // --- retry failed grants -----------------------------------------------
  const RETRY_NOW = NOW + 2 * 60_000;
  const RETRY_LATER = RETRY_NOW + 2 * 60_000;
  const RETRY_LAST = RETRY_LATER + 2 * 60_000;
  for (let offset = 0; offset < 7; offset += 1) playDay(GUILD, 'retry-user', 'RetryPlayer', offset, 60);
  const economy = getGuildSettings(GUILD).economy;
  saveGuildSettings(
    GUILD,
    { economy: { ...economy, minted: true, mintSources: { ...economy.mintSources, daily: false } } },
    { actorId: 'admin' },
  );
  const failed = await grantLoginStreakRewards({ guildId: GUILD, userId: 'retry-user', member, now: NOW, config });
  is(failed.granted.length, 1, 'the milestone was not claimed when one part failed');
  ok(failed.granted[0].pending.includes('currency'), 'the failed currency part was not kept for a retry');
  is(countPendingLoginStreakRewards(GUILD), 1, 'the failed grant is not counted');

  // A retry while the source is still off keeps the part pending.
  const stillOff = await retryLoginStreakGrants(null, { guildId: GUILD, now: RETRY_NOW });
  is(stillOff.length, 1, 'the failed grant was not picked up for a retry');
  ok(stillOff[0].pending.includes('currency'), 'a retry paid while the source was off');

  // Turn the source back on: the retry pays the missing part only.
  saveGuildSettings(
    GUILD,
    {
      economy: {
        ...getGuildSettings(GUILD).economy,
        mintSources: { ...getGuildSettings(GUILD).economy.mintSources, daily: true },
      },
    },
    { actorId: 'admin' },
  );
  const retried = await retryLoginStreakGrants(null, { guildId: GUILD, now: RETRY_LATER });
  is(retried.length, 1, 'the failed grant was not retried');
  ok(retried[0].delivered.includes('currency'), 'the retry did not pay the currency');
  is(retried[0].pending.length, 0, 'the retry left a part pending');
  is(countPendingLoginStreakRewards(GUILD), 0, 'the retry did not close the grant');
  is((await retryLoginStreakGrants(null, { guildId: GUILD, now: RETRY_LATER })).length, 0, 'a closed grant was retried again');

  // A role that Discord refused waits for the member, then pays on a retry.
  for (let offset = 0; offset < 7; offset += 1) playDay(GUILD, 'role-retry', 'RoleRetry', offset, 60);
  const badMember = {
    roles: { cache: { has: () => false }, add: async () => { throw new Error('missing permissions'); } },
  };
  const roleFailed = await grantLoginStreakRewards({ guildId: GUILD, userId: 'role-retry', member: badMember, now: NOW, config });
  ok(roleFailed.granted[0].pending.includes('role'), 'a failed role was not kept for a retry');
  const noMemberRetry = await retryLoginStreakGrants(null, { guildId: GUILD, now: RETRY_LATER });
  ok(noMemberRetry[0].pending.includes('role'), 'a role retry ran without the member');
  const fakeClient = { guilds: { cache: new Map([[GUILD, { members: { fetch: async () => member } }]]) } };
  const roleRetried = await retryLoginStreakGrants(fakeClient, { guildId: GUILD, now: RETRY_LAST });
  ok(roleRetried[0].delivered.includes('role'), 'the role retry did not add the role');
  is(roleRetried[0].pending.length, 0, 'the role retry left a part pending');

  // --- safe retries --------------------------------------------------------
  // A crash can leave a paid part unrecorded. The payment key must stop the
  // next retry from paying the same part again.
  const beforeSafe = balances(GUILD, 'retry-user').wallet;
  getDb()
    .prepare(
      "UPDATE login_streak_rewards SET delivered = '[]', pending = '[\"currency\"]', completed_at = NULL WHERE guild_id = ? AND user_id = ?",
    )
    .run(GUILD, 'retry-user');
  const safeClient = { guilds: { cache: new Map([[GUILD, { members: { fetch: async () => member } }]]) } };
  const safe = await retryLoginStreakGrants(safeClient, { guildId: GUILD, now: RETRY_LAST + 2 * 60_000 });
  is(safe.length, 1, 'the simulated crash row was not retried');
  is(balances(GUILD, 'retry-user').wallet, beforeSafe, 'a retry paid the same currency twice');
  ok(safe[0].delivered.includes('currency'), 'the safe retry did not mark the paid currency as done');
  is(safe[0].pending.length, 0, 'the safe retry left a part pending');

  // --- pay now ------------------------------------------------------------
  claimLoginStreakReward({
    guildId: GUILD,
    userId: 'paynow-user',
    milestone: 7,
    streakStart: '2026-12-07',
    at: NOW,
    payload: { days: 7, amount: 250, kit: null, roleId: null, badgeId: null },
    pending: ['currency'],
  });
  getDb()
    .prepare("UPDATE login_streak_rewards SET attempts = 5 WHERE guild_id = ? AND user_id = 'paynow-user'")
    .run(GUILD);
  const beforePay = balances(GUILD, 'paynow-user').wallet;
  const paid = await payStuckLoginStreakGrant(null, {
    guildId: GUILD,
    userId: 'paynow-user',
    milestone: 7,
    streakStart: '2026-12-07',
    now: NOW,
  });
  ok(paid.delivered.includes('currency'), 'pay now did not pay the stuck currency');
  is(balances(GUILD, 'paynow-user').wallet, beforePay + 250, 'pay now credited the wrong amount');
  await payStuckLoginStreakGrant(null, {
    guildId: GUILD,
    userId: 'paynow-user',
    milestone: 7,
    streakStart: '2026-12-07',
    now: NOW,
  });
  is(balances(GUILD, 'paynow-user').wallet, beforePay + 250, 'pay now paid the same grant twice');

  // A second row stays stuck, so the failed screen has a picker.
  claimLoginStreakReward({
    guildId: GUILD,
    userId: 'stuck-two',
    milestone: 7,
    streakStart: '2026-12-07',
    at: NOW,
    payload: { days: 7, amount: 100, kit: null, roleId: null, badgeId: null },
    pending: ['currency'],
  });
  getDb()
    .prepare("UPDATE login_streak_rewards SET attempts = 5 WHERE guild_id = ? AND user_id = 'stuck-two'")
    .run(GUILD);

  // A free kit with the same key is added once, not twice.
  await provideKit({ guildId: GUILD, userId: 'kit-safe', kit: { name: 'SafeKit', price: 0 }, dedupeKey: 'test-kit-safe' });
  await provideKit({ guildId: GUILD, userId: 'kit-safe', kit: { name: 'SafeKit', price: 0 }, dedupeKey: 'test-kit-safe' });
  const safeKit = listItems(GUILD, 'kit-safe').find((item) => item.item_key === 'kit:SafeKit');
  is(safeKit?.quantity, 1, 'a repeated free kit was added twice');

  // --- reset hour ---------------------------------------------------------
  const RESET_GUILD = 'login-streak-reset';
  const resetSettings = getGuildSettings(RESET_GUILD);
  saveGuildSettings(
    RESET_GUILD,
    {
      streak: {
        ...resetSettings.streak,
        login: {
          enabled: true,
          minutesPerDay: 30,
          resetHour: 6,
          milestones: [{ days: 7, currency: null, amount: 100, kit: null, roleId: null, badgeId: null }],
        },
      },
    },
    { actorId: 'admin' },
  );
  const resetConfig = loginStreakConfig(getGuildSettings(RESET_GUILD));
  is(resetConfig.resetHour, 6, 'the reset hour was not saved');
  is(
    dayKey(Date.parse('2026-12-13T03:00:00.000Z'), 6),
    '2026-12-12',
    'the reset hour did not move an early session to the day before',
  );
  openSession({
    guildId: RESET_GUILD,
    serverId: 'srv-login',
    gamertag: 'ResetPlayer',
    userId: 'reset-user',
    startedAt: Date.parse('2026-12-13T03:00:00.000Z'),
  });
  closeSession({ guildId: RESET_GUILD, gamertag: 'ResetPlayer', endedAt: Date.parse('2026-12-13T04:00:00.000Z') });
  is(
    minutesOnDay(RESET_GUILD, 'reset-user', '2026-12-12', NOW, 6),
    60,
    'the minutes before the reset hour are on the wrong day',
  );
  const resetState = loginStreakState(RESET_GUILD, 'reset-user', { now: NOW, config: resetConfig });
  is(resetState.todayMinutes, 0, 'a session before the reset hour counted for the new day');
  is(resetState.streak, 1, 'the day before the reset hour did not count');

  // --- server offset ------------------------------------------------------
  const OFFSET_GUILD = 'login-streak-offset';
  const offsetSettings = getGuildSettings(OFFSET_GUILD);
  saveGuildSettings(
    OFFSET_GUILD,
    {
      streak: {
        ...offsetSettings.streak,
        login: {
          enabled: true,
          minutesPerDay: 30,
          utcOffsetMinutes: 330,
          milestones: [{ days: 7, currency: null, amount: 100, kit: null, roleId: null, badgeId: null }],
        },
      },
    },
    { actorId: 'admin' },
  );
  const offsetConfig = loginStreakConfig(getGuildSettings(OFFSET_GUILD));
  is(offsetConfig.utcOffsetMinutes, 330, 'the server offset was not saved');
  is(
    dayKey(Date.parse('2026-12-12T20:00:00.000Z'), 0, 330),
    '2026-12-13',
    'the server offset did not move an evening session to the next day',
  );
  openSession({
    guildId: OFFSET_GUILD,
    serverId: 'srv-login',
    gamertag: 'OffsetPlayer',
    userId: 'offset-user',
    startedAt: Date.parse('2026-12-12T20:00:00.000Z'),
  });
  closeSession({ guildId: OFFSET_GUILD, gamertag: 'OffsetPlayer', endedAt: Date.parse('2026-12-12T21:00:00.000Z') });
  is(
    minutesOnDay(OFFSET_GUILD, 'offset-user', '2026-12-13', NOW, 0, 330),
    60,
    'the offset minutes are not on the server day',
  );
  is(
    minutesOnDay(OFFSET_GUILD, 'offset-user', '2026-12-12', NOW, 0, 330),
    0,
    'the offset minutes still count on the UTC day',
  );
  const offsetState = loginStreakState(OFFSET_GUILD, 'offset-user', { now: NOW, config: offsetConfig });
  ok(offsetState.countedToday, 'the server offset day did not count');

  // --- one day reminder ---------------------------------------------------
  const REMIND_GUILD = 'login-streak-remind';
  const remindSettings = getGuildSettings(REMIND_GUILD);
  saveGuildSettings(
    REMIND_GUILD,
    {
      streak: {
        ...remindSettings.streak,
        login: {
          enabled: true,
          minutesPerDay: 30,
          milestones: [{ days: 7, currency: 'coins', amount: 100, kit: null, roleId: null, badgeId: null }],
        },
      },
    },
    { actorId: 'admin' },
  );
  for (let offset = 0; offset < 6; offset += 1) playDay(REMIND_GUILD, 'remind-user', 'RemindPlayer', offset, 60);
  const dms = [];
  const remindClient = {
    guilds: {
      cache: new Map([
        [
          REMIND_GUILD,
          { id: REMIND_GUILD, name: 'Reminder server', members: { fetch: async () => member } },
        ],
      ]),
    },
    users: {
      fetch: async (id) => ({
        send: async (payload) => {
          dms.push({ id, payload });
          return { id: 'dm' };
        },
      }),
    },
  };
  const swept = await runLoginStreakSweep(remindClient, { now: NOW });
  ok(swept.some((entry) => entry.reminder === 7), 'the one day reminder was not sent');
  is(dms.length, 1, 'the reminder sent the wrong number of messages');
  ok(JSON.stringify(dms[0].payload).includes('7 day'), 'the reminder does not name the milestone');
  await runLoginStreakSweep(remindClient, { now: NOW + 60_000 });
  is(dms.length, 1, 'the same reminder was sent twice');

  // A closed inbox must not burn the reminder: the next sweep tries again.
  for (let offset = 0; offset < 6; offset += 1) playDay(REMIND_GUILD, 'retry-remind', 'RetryPlayer', offset, 60);
  const retryDms = [];
  let refuseSends = 1;
  const retryClient = {
    guilds: {
      cache: new Map([
        [REMIND_GUILD, { id: REMIND_GUILD, name: 'Reminder server', members: { fetch: async () => member } }],
      ]),
    },
    users: {
      fetch: async (id) => ({
        send: async (payload) => {
          if (refuseSends > 0) {
            refuseSends -= 1;
            throw new Error('Cannot send messages to this user');
          }
          retryDms.push({ id, payload });
          return { id: 'dm' };
        },
      }),
    },
  };
  const failedSweep = await runLoginStreakSweep(retryClient, { now: NOW });
  ok(
    !failedSweep.some((entry) => entry.userId === 'retry-remind' && entry.reminder),
    'a failed reminder was reported as sent',
  );
  is(retryDms.length, 0, 'a failed reminder was counted as delivered');
  const retrySweep = await runLoginStreakSweep(retryClient, { now: NOW + 60_000 });
  ok(
    retrySweep.some((entry) => entry.userId === 'retry-remind' && entry.reminder === 7),
    'a failed reminder was not retried',
  );
  is(retryDms.length, 1, 'the retried reminder sent the wrong number of messages');
  await runLoginStreakSweep(retryClient, { now: NOW + 120_000 });
  is(retryDms.length, 1, 'the retried reminder was sent twice');
  ok(
    claimLoginStreakReminder({
      guildId: REMIND_GUILD,
      userId: 'remind-user',
      milestone: 14,
      streakStart: dayKey(NOW - 5 * DAY),
      at: NOW,
    }),
    'a new reminder key was refused',
  );
  ok(pruneLoginStreakReminders(NOW + 1) >= 2, 'old reminders were not pruned');

  // --- stuck alerts and old grants ----------------------------------------
  getDb()
    .prepare(
      `INSERT INTO login_streak_rewards (guild_id, user_id, milestone, streak_start, granted_at, payload, pending, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(GUILD, 'stuck-user', 7, '2026-12-07', 1, '{"days":7}', '["currency"]', 5);
  const stuckRows = listStuckLoginStreakRewards();
  ok(
    stuckRows.some((row) => row.user_id === 'stuck-user'),
    'a grant that used every attempt was not listed for staff',
  );
  markLoginStreakRewardAlerted({ guildId: GUILD, userId: 'stuck-user', milestone: 7, streakStart: '2026-12-07' });
  ok(
    !listStuckLoginStreakRewards().some((row) => row.user_id === 'stuck-user'),
    'an alerted grant was reported a second time',
  );

  const oldGrant = getDb()
    .prepare('SELECT 1 FROM login_streak_rewards WHERE user_id = ?')
    .get('stuck-user');
  ok(Boolean(oldGrant), 'the old grant row is missing before the prune');
  ok(pruneLoginStreakRewards(Date.now() - 365 * 86_400_000) >= 1, 'old grants were not pruned');
  ok(!getDb().prepare('SELECT 1 FROM login_streak_rewards WHERE user_id = ?').get('stuck-user'), 'an old grant survived the prune');
  ok(countLoginStreakRewards(GUILD) > 0, 'the prune removed recent grants');

  // --- payment key pruning ------------------------------------------------
  claimRewardDeliveryKey('test-old-key', 1);
  claimRewardDeliveryKey('test-new-key', Date.now());
  const pruned = pruneRewardDeliveryKeys(Date.now() - 30 * 86_400_000);
  ok(pruned >= 1, 'the old payment key was not pruned');
  ok(!hasRewardDeliveryKey('test-old-key'), 'an old payment key survived the prune');
  ok(hasRewardDeliveryKey('test-new-key'), 'a fresh payment key was pruned');

  // --- settings cleaning -------------------------------------------------
  is(
    normalizeLoginMilestones([{ days: 14 }, { days: 7 }, { days: 7 }, { days: 0 }, { days: 500 }]).map((entry) => entry.days),
    [7, 14, 365],
    'milestones are not cleaned and sorted',
  );

  // --- panel and controls ------------------------------------------------
  const panel = await loginPanel.render({ ctx: { guildId: GUILD, guild: { id: GUILD } }, params: {} });
  const panelText = JSON.stringify(panel);
  ok(panelText.includes('Login streak'), 'the panel title is missing');
  ok(panelText.includes('30 min'), 'the panel does not show the time per day');
  ok(panelText.includes('login-streak:minutes'), 'the panel has no time button');
  ok(panelText.includes('login-streak:tab'), 'the panel has no role and badge tab');
  ok(panelText.includes('Retry'), 'the panel has no retry button');
  ok(panelText.includes('login-streak:retry'), 'the retry button has no action');
  ok(panelText.includes('Login streak'), 'the panel has no tab label');
  ok(panelText.includes('login-streak:retries'), 'the panel has no retry settings button');
  ok(panelText.includes('login-streak:tab'), 'the panel has no failed tab button');
  ok(panelText.includes('UTC'), 'the panel does not show the time zone');
  is(payloadLimitIssues(panel, 'login streak'), [], 'the login streak panel breaks a Discord limit');

  const failedPanel = await loginPanel.render({
    ctx: { guildId: GUILD, guild: { id: GUILD } },
    params: { days: 7, tab: 'failed' },
  });
  const failedText = JSON.stringify(failedPanel);
  ok(failedText.includes('login-streak:stuck'), 'the failed screen has no stuck grant picker');
  ok(failedText.includes('Pay now'), 'the failed screen has no pay now button');
  ok(failedText.includes('Retry all'), 'the failed screen has no retry all button');
  is(payloadLimitIssues(failedPanel, 'login streak failed'), [], 'the failed screen breaks a Discord limit');

  const extrasPanel = await loginPanel.render({
    ctx: { guildId: GUILD, guild: { id: GUILD } },
    params: { days: 7, tab: 'extras' },
  });
  const extrasText = JSON.stringify(extrasPanel);
  ok(extrasText.includes('login-streak:currency'), 'the reward screen has no currency menu');
  ok(extrasText.includes('login-streak:role'), 'the reward screen has no role menu');
  ok(extrasText.includes('login-streak:badge'), 'the reward screen has no badge menu');
  is(payloadLimitIssues(extrasPanel, 'login streak extras'), [], 'the reward screen breaks a Discord limit');

  const ctx = {
    guildId: GUILD,
    userId: 'admin',
    guild: { id: GUILD },
    args: [],
    values: [],
    panel: async (id, params) => ({ id, params }),
    modal: async (builder) => ({ modal: builder }),
  };

  await loginComponent.execute({
    ...ctx,
    args: ['minutes'],
    isModal: true,
    option: (name) => (name === 'reset' ? '6' : name === 'offset' ? '330' : '45'),
  });
  is(getGuildSettings(GUILD).streak.login.minutesPerDay, 45, 'the time per day was not saved');
  is(getGuildSettings(GUILD).streak.login.resetHour, 6, 'the reset hour was not saved');
  is(getGuildSettings(GUILD).streak.login.utcOffsetMinutes, 330, 'the server offset was not saved');

  await loginComponent.execute({
    ...ctx,
    args: ['retries'],
    isModal: true,
    option: (name) => (name === 'attempts' ? '7' : name === 'every' ? '9' : 'no'),
  });
  is(getGuildSettings(GUILD).streak.login.retryAttempts, 7, 'the retry count was not saved');
  is(getGuildSettings(GUILD).streak.login.retryEveryMinutes, 9, 'the retry window was not saved');
  is(getGuildSettings(GUILD).streak.login.remindersEnabled, false, 'the reminder switch was not saved');

  const paynowResult = await loginComponent.execute({
    ...ctx,
    args: ['paynow', '7', 'paynow-user', '7', '2026-12-07'],
  });
  is(
    paynowResult.params.notice,
    'The grant is paid. The player has the full reward now.',
    'pay now did not report a paid grant',
  );

  await loginComponent.execute({ ...ctx, args: ['amount', '7'], isModal: true, option: () => '750' });
  is(getGuildSettings(GUILD).streak.login.milestones[0].amount, 750, 'the amount was not saved');

  await loginComponent.execute({ ...ctx, args: ['kit', '7'], isModal: true, option: () => 'Raider' });
  is(getGuildSettings(GUILD).streak.login.milestones[0].kit, 'Raider', 'the kit was not saved');

  await loginComponent.execute({ ...ctx, args: ['currency', '7'], values: ['scrap'] });
  is(getGuildSettings(GUILD).streak.login.milestones[0].currency, 'scrap', 'the currency was not saved');

  await loginComponent.execute({ ...ctx, args: ['role', '7'], values: ['role-2'] });
  is(getGuildSettings(GUILD).streak.login.milestones[0].roleId, 'role-2', 'the role was not saved');

  await loginComponent.execute({ ...ctx, args: ['badge', '7'], values: ['none'] });
  is(getGuildSettings(GUILD).streak.login.milestones[0].badgeId, null, 'the badge was not cleared');

  await loginComponent.execute({ ...ctx, args: ['toggle'] });
  is(getGuildSettings(GUILD).streak.login.enabled, false, 'the toggle did not turn the streak off');

  // --- player view -------------------------------------------------------
  saveGuildSettings(
    GUILD,
    { streak: { ...getGuildSettings(GUILD).streak, login: { ...getGuildSettings(GUILD).streak.login, enabled: true } } },
    { actorId: 'admin' },
  );
  const accessPanel = await streakAdminPanel.render({
    ctx: { guildId: GUILD, guild: { id: GUILD } },
    params: { day: 3, tab: 'access' },
  });
  const accessText = JSON.stringify(accessPanel);
  ok(accessText.includes('streakcfg:reqrole'), 'the access screen has no required role picker');
  ok(accessText.includes('streakcfg:minlevel'), 'the access screen has no level button');
  is(payloadLimitIssues(accessPanel, 'streak admin access'), [], 'the access screen breaks a Discord limit');
  is(
    payloadLimitIssues(
      await streakAdminPanel.render({ ctx: { guildId: GUILD, guild: { id: GUILD } }, params: { day: 3 } }),
      'streak admin rewards',
    ),
    [],
    'the rewards screen breaks a Discord limit',
  );

  const claim = await claimPanel.render({
    ctx: { guildId: GUILD, userId: USER, guild: { id: GUILD }, member: null },
    params: {},
  });
  const claimText = JSON.stringify(claim);
  ok(claimText.includes('Login streak'), 'the claim panel does not show the login streak');
  ok(claimText.includes('7 day'), 'the claim panel does not show the streak length');

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testLoginStreak();
  closeDatabase();
  console.log(`Login streak test OK (${count} checks).`);
}
