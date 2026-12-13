import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { ensureGuild, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { activeBountiesFor, placeBounty } from '../src/db/repositories/bounties.js';
import { balances } from '../src/services/economy-service.js';
import { accountFor } from '../src/services/progression-service.js';
import { badgesFor } from '../src/services/badge-service.js';
import { handleUcordRewards } from '../src/services/ucord-rewards.js';

/**
 * Offline checks for the UCORD reward pipeline.
 *
 * The database is in memory. Every payout must fire once per event id, NPC and
 * unlinked kills must pay nothing, and a broken Discord client must never throw
 * through the RCON path.
 */
const GUILD = 'ucord-rewards-guild';
const KILLER = '200000000000000301';
const VICTIM = '200000000000000302';
const GHOST = 'GhostPlayer';

const killEvent = (eventId, overrides = {}) => ({
  eventId,
  guildId: GUILD,
  serverId: 'server-1',
  type: 'player_kill',
  source: 'rcon_line',
  verification: 'confirmed',
  playerName: 'Killer',
  targetPlayerName: 'Victim',
  occurredAt: Date.now(),
  payload: {},
  ...overrides,
});

const joinEvent = (eventId) => ({
  eventId,
  guildId: GUILD,
  serverId: 'server-1',
  type: 'player_connected',
  source: 'rcon_line',
  verification: 'confirmed',
  playerName: 'Killer',
  targetPlayerName: null,
  occurredAt: Date.now(),
  payload: {},
});

export async function testUcordRewards() {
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
  ensureGuild({ id: GUILD, name: 'UCORD Rewards' });
  patchGuildSetting(GUILD, 'channels.killfeed', '900000000000000001');
  upsertLink({ guildId: GUILD, userId: KILLER, platform: 'xbox', gamertag: 'Killer' });
  upsertLink({ guildId: GUILD, userId: VICTIM, platform: 'xbox', gamertag: 'Victim' });

  placeBounty({ guildId: GUILD, targetId: VICTIM, placedBy: 'backer', amount: 500 });
  const before = balances(GUILD, KILLER).wallet;

  const first = await handleUcordRewards(killEvent('ucord-kill-1'));
  is(first.paid, 500, 'the bounty was not paid');
  is(balances(GUILD, KILLER).wallet, before + 500, 'the wallet does not hold the bounty');
  ok(first.badges.includes('first_blood'), 'first kill badge missing');

  // The same event id must never pay or award twice.
  const duplicate = await handleUcordRewards(killEvent('ucord-kill-1'));
  is(duplicate.paid, 0, 'a duplicate event paid again');
  is(balances(GUILD, KILLER).wallet, before + 500, 'a duplicate event changed the wallet');
  is(badgesFor(GUILD, KILLER).filter((badge) => badge.badge_id === 'first_blood').length, 1, 'badge doubled');

  // An NPC kill is not a PvP kill: no bounty, no badge.
  placeBounty({ guildId: GUILD, targetId: VICTIM, placedBy: 'backer', amount: 300 });
  const npc = await handleUcordRewards(killEvent('ucord-kill-npc', { payload: { npc: true } }));
  is(npc.skipped, 'npc kill', 'an NPC kill was not skipped');
  is(npc.paid, 0, 'an NPC kill paid a bounty');
  ok(activeBountiesFor(GUILD, VICTIM).length === 1, 'an NPC kill closed a bounty');

  // An unlinked killer cannot be paid.
  const ghost = await handleUcordRewards(killEvent('ucord-kill-ghost', { playerName: GHOST }));
  is(ghost.paid, 0, 'an unlinked killer was paid');
  ok(activeBountiesFor(GUILD, VICTIM).length === 1, 'an unlinked kill closed a bounty');

  // A confirmed join pays session XP once.
  const xpBefore = Number(accountFor(GUILD, KILLER)?.xp ?? 0);
  const join = await handleUcordRewards(joinEvent('ucord-join-1'));
  is(join.xp, 2, 'session XP was not awarded');
  is(Number(accountFor(GUILD, KILLER)?.xp ?? 0), xpBefore + 2, 'session XP did not reach the account');
  const joinAgain = await handleUcordRewards(joinEvent('ucord-join-1'));
  is(joinAgain.xp, 0, 'a duplicate join paid XP again');

  // A broken Discord client must not throw through the pipeline.
  placeBounty({ guildId: GUILD, targetId: VICTIM, placedBy: 'backer', amount: 100 });
  const brokenClient = {
    channels: {
      fetch: async () => {
        throw new Error('channel fetch failed');
      },
    },
  };
  const withBrokenClient = await handleUcordRewards(killEvent('ucord-kill-alert', { playerName: 'Killer' }), {
    client: brokenClient,
  });
  // The NPC test left a 300 bounty open, so this kill claims 300 + 100.
  is(withBrokenClient.paid, 400, 'a failing alert blocked the payout');

  // Inferred events are not facts, so they pay nothing.
  const inferred = await handleUcordRewards(
    killEvent('ucord-kill-inferred', { verification: 'inferred', payload: {} }),
  );
  is(inferred.skipped, 'inferred', 'an inferred event was rewarded');

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testUcordRewards();
  closeDatabase();
  console.log(`UCORD reward test OK (${count} checks).`);
}
