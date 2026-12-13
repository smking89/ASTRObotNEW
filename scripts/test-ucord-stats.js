import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import {
  claimUcordReward,
  getPlayerStat,
  listWipeSummaries,
  topUcordPlayers,
} from '../src/db/repositories/ucord-stats.js';
import { applyUcordStats, currentWipeKey, syncWipeLayer } from '../src/services/ucord-player-stats.js';
import { createWipeProfile } from '../src/db/repositories/wipes.js';

/**
 * Offline checks for the UCORD stat layer.
 *
 * A fixed wipe key keeps the test independent of wipe profiles: the service
 * takes the key as an override, and production reads the newest profile.
 */
export async function testUcordStats() {
  let checks = 0;
  const is = (actual, expected, message) => {
    assert.deepEqual(actual, expected, message);
    checks += 1;
  };
  const ok = (value, message) => {
    assert.ok(value, message);
    checks += 1;
  };

  initDatabase({ path: ':memory:' });
  const guild = 'ucord-stats-guild';
  const event = (type, extra = {}) => ({
    eventId: `evt-${type}-${Math.random().toString(16).slice(2)}`,
    guildId: guild,
    serverId: 'server-1',
    type,
    source: 'rcon_line',
    verification: 'confirmed',
    playerName: 'Alpha',
    targetPlayerName: null,
    occurredAt: Date.now(),
    payload: {},
    ...extra,
  });

  // First event fixes the wipe key for this guild.
  applyUcordStats(event('player_connected'), { wipeKey: 'wipe-1' });
  let stats = getPlayerStat(guild, 'Alpha', { layer: 'lifetime' });
  is(stats.joins, 1, 'join did not count');
  is(stats.kills, 0, 'a join added a kill');

  applyUcordStats(event('player_kill', { targetPlayerName: 'Bravo' }), { wipeKey: 'wipe-1' });
  stats = getPlayerStat(guild, 'Alpha', { layer: 'lifetime' });
  is(stats.kills, 1, 'kill was not counted');
  is(stats.streak, 1, 'kill streak did not start');
  is(stats.bestStreak, 1, 'best streak did not start');
  const victim = getPlayerStat(guild, 'Bravo', { layer: 'lifetime' });
  is(victim.deaths, 1, 'victim death was not counted');
  is(victim.streak, 0, 'a death did not reset the streak');

  applyUcordStats(event('player_kill', { targetPlayerName: 'Bravo' }), { wipeKey: 'wipe-1' });
  stats = getPlayerStat(guild, 'Alpha', { layer: 'lifetime' });
  is(stats.streak, 2, 'second kill did not grow the streak');
  is(stats.bestStreak, 2, 'best streak did not grow');
  is(stats.kd, 2, 'KD is wrong for a player with no deaths');

  applyUcordStats(event('player_death'), { wipeKey: 'wipe-1' });
  stats = getPlayerStat(guild, 'Alpha', { layer: 'lifetime' });
  is(stats.deaths, 1, 'own death was not counted');
  is(stats.streak, 0, 'own death did not reset the streak');
  is(stats.bestStreak, 2, 'best streak was lost on death');

  // NPC kills are events, but never PvP stats.
  const before = getPlayerStat(guild, 'Alpha', { layer: 'lifetime' });
  applyUcordStats(event('player_kill', { targetPlayerName: 'Wolf', payload: { npc: true } }), { wipeKey: 'wipe-1' });
  const after = getPlayerStat(guild, 'Alpha', { layer: 'lifetime' });
  is(after.kills, before.kills, 'an NPC kill added a PvP kill');
  is(after.streak, before.streak, 'an NPC kill changed the streak');
  is(getPlayerStat(guild, 'Wolf', { layer: 'lifetime' }), null, 'an NPC got a player row');

  applyUcordStats(event('raid_damage'), { wipeKey: 'wipe-1' });
  is(getPlayerStat(guild, 'Alpha', { layer: 'lifetime' }).raidEvents, 1, 'raid damage was not counted');

  // A new wipe archives the wipe layer and keeps lifetime totals.
  const transition = syncWipeLayer(guild, Date.now(), 'wipe-2');
  is(transition.changed, true, 'wipe change was not detected');
  is(transition.archived, 2, 'wipe layer did not archive its players');
  const lifetime = getPlayerStat(guild, 'Alpha', { layer: 'lifetime' });
  is(lifetime.kills, 2, 'lifetime kills were lost on a wipe');
  is(getPlayerStat(guild, 'Alpha', { layer: 'wipe', wipeKey: 'wipe-2' }), null, 'wipe rows survived the reset');

  const summaries = listWipeSummaries(guild);
  is(summaries.length, 1, 'wipe summary was not saved');
  ok(summaries[0].payload.some((row) => row.player_name === 'Alpha'), 'summary lost the player');

  applyUcordStats(event('player_kill', { targetPlayerName: 'Bravo' }), { wipeKey: 'wipe-2' });
  is(getPlayerStat(guild, 'Alpha', { layer: 'wipe', wipeKey: 'wipe-2' }).kills, 1, 'new wipe did not start clean');
  is(getPlayerStat(guild, 'Alpha', { layer: 'lifetime' }).kills, 3, 'lifetime did not keep growing');

  const board = topUcordPlayers(guild, { layer: 'lifetime', metric: 'kills', limit: 5 });
  is(board[0].player_name, 'Alpha', 'kill board is not sorted');

  // The live path reads the wipe key from the newest real profile, ignores a
  // test profile, and archives the old wipe layer exactly once.
  const wipeGuild = 'ucord-stats-wipe-guild';
  const makeProfile = (name, nextWipeAt, extra = {}) =>
    createWipeProfile({ guildId: wipeGuild, serverId: 'server-1', name, nextWipeAt, ...extra });
  makeProfile('Old wipe', 1_000);
  makeProfile('Test wipe', 9_000, { isTest: true });
  const newWipe = makeProfile('New wipe', 5_000);
  is(currentWipeKey(wipeGuild), `${newWipe.id}:${newWipe.next_wipe_at}`, 'the wipe key ignored the profile list');

  applyUcordStats(event('player_connected', { guildId: wipeGuild }), { now: 10 });
  applyUcordStats(event('player_kill', { guildId: wipeGuild, targetPlayerName: 'Bravo' }), { now: 20 });
  is(getPlayerStat(wipeGuild, 'Alpha', { layer: 'wipe' }).kills, 1, 'the profile wipe layer did not fill');

  // A second event in the same wipe must not archive or reset anything.
  const repeat = syncWipeLayer(wipeGuild, 30);
  is(repeat.changed, false, 'an unchanged wipe reported a change');
  is(repeat.archived, 0, 'an unchanged wipe archived rows');
  is(listWipeSummaries(wipeGuild).length, 0, 'an unchanged wipe saved a summary');
  is(getPlayerStat(wipeGuild, 'Alpha', { layer: 'wipe' }).kills, 1, 'an unchanged wipe reset the layer');

  // A newer profile archives the old layer once, resets it, and keeps lifetime.
  const nextWipe = makeProfile('Next wipe', 20_000);
  const rollover = syncWipeLayer(wipeGuild, 40);
  is(rollover.changed, true, 'a new profile was not detected');
  is(rollover.archived, 2, 'the profile wipe layer did not archive');
  is(
    getPlayerStat(wipeGuild, 'Alpha', { layer: 'wipe', wipeKey: `${nextWipe.id}:${nextWipe.next_wipe_at}` }),
    null,
    'the wipe layer survived the reset',
  );
  is(getPlayerStat(wipeGuild, 'Alpha', { layer: 'lifetime' }).kills, 1, 'lifetime kills were lost on the reset');
  const wipeSummaries = listWipeSummaries(wipeGuild);
  is(wipeSummaries.length, 1, 'the reset did not save one summary');
  ok(wipeSummaries[0].payload.some((row) => row.player_name === 'Alpha'), 'the summary lost the player');
  is(syncWipeLayer(wipeGuild, 50).archived, 0, 'a repeated sync archived the wipe again');

  // One reward row per event id, even after a retry.
  ok(claimUcordReward({ eventId: 'evt-pay', guildId: guild, kind: 'bounty', amount: 50 }), 'first reward claim failed');
  ok(!claimUcordReward({ eventId: 'evt-pay', guildId: guild, kind: 'bounty', amount: 50 }), 'a duplicate reward was claimed');

  // `npm run check` owns the connection and closes it later. A direct run
  // closes its own database.
  if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) closeDatabase();
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testUcordStats();
  console.log(`UCORD stats test OK (${count} checks).`);
}
