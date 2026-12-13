import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { getGuildSettings, saveGuildSettings } from '../src/db/repositories/guilds.js';
import { closeSession, openSession } from '../src/db/repositories/sessions.js';
import { countLoginStreakRewards } from '../src/db/repositories/login-streak.js';
import { listBadges } from '../src/services/badge-service.js';
import {
  dayKey,
  grantLoginStreakRewards,
  loginStreakConfig,
  loginStreakState,
  minutesOnDay,
  normalizeLoginMilestones,
} from '../src/services/login-streak-service.js';
import loginPanel from '../src/panels/login-streak.js';
import loginComponent from '../src/components/login-streak.js';
import claimPanel from '../src/panels/claim.js';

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

  // --- minutes and streak ------------------------------------------------
  for (let offset = 0; offset < 7; offset += 1) playDay(GUILD, USER, 'LoginPlayer', offset, 60);
  is(minutesOnDay(GUILD, USER, dayKey(NOW), NOW), 60, 'the day minutes are wrong');

  const state = loginStreakState(GUILD, USER, { now: NOW, config });
  is(state.streak, 7, 'seven days on the server did not make a 7 day streak');
  ok(state.countedToday, 'today did not count');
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
  ok(panelText.includes('login-streak:currency'), 'the panel has no currency menu');

  const ctx = {
    guildId: GUILD,
    userId: 'admin',
    guild: { id: GUILD },
    args: [],
    values: [],
    panel: async (id, params) => ({ id, params }),
    modal: async (builder) => ({ modal: builder }),
  };

  await loginComponent.execute({ ...ctx, args: ['minutes'], isModal: true, option: () => '45' });
  is(getGuildSettings(GUILD).streak.login.minutesPerDay, 45, 'the time per day was not saved');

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
