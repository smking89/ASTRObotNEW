import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase, closeDatabase, getDb } from '../src/db/index.js';
import { archiveWipeLayer, bumpPlayerStat } from '../src/db/repositories/ucord-stats.js';
import { playerCombatLine, verifiedActivitySummary } from '../src/services/ucord-read-model.js';
import { payloadLimitIssues } from '../src/ui/limits.js';
import analyticsPanel from '../src/panels/analytics.js';
import modPanel from '../src/panels/mod.js';

/**
 * Offline checks for the verified UCORD read model and the two panels that show
 * it. Events and stats are written directly, so the test needs no Discord.
 */

const DAY = 86_400_000;
const GUILD = 'surface-guild';

let eventSeq = 0;
function insertEvent({ guildId = GUILD, type, at, player = null, target = null, npc = 0 }) {
  eventSeq += 1;
  getDb()
    .prepare(
      `INSERT INTO ucord_events (
         event_id, guild_id, provider, event_type, event_source, verification,
         confidence, player_name, target_player_name, occurred_at, received_at, payload, npc
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      `surface-event-${eventSeq}`,
      guildId,
      'rcon',
      type,
      'rcon_line',
      'confirmed',
      1,
      player,
      target,
      at,
      at,
      JSON.stringify({}),
      npc ? 1 : 0,
    );
}

const stripSafeTags = (text) =>
  String(text)
    .replace(/<@!?\d{17,20}>/g, '<mention>')
    .replace(/<#\d{17,20}>/g, '<channel>')
    .replace(/<a?:\w+:\d{17,20}>/g, '<emoji>');

export async function testUcordSurfaces() {
  let checks = 0;
  const is = (actual, expected, label) => {
    assert.deepEqual(actual, expected, label);
    checks += 1;
  };
  const ok = (value, label) => {
    assert.ok(value, label);
    checks += 1;
  };

  initDatabase({ path: ':memory:' });
  const now = Date.now();

  // --- empty guild: zeros, never null --------------------------------------
  const empty = verifiedActivitySummary('empty-guild', { now });
  is(empty.total, 0, 'empty guild total');
  is(empty.kills, 0, 'empty guild kills');
  is(empty.allTime.total, 0, 'empty guild all-time');
  is(empty.topWipe, [], 'empty guild wipe board');
  is(playerCombatLine('empty-guild', 'Nobody').wipeKills, 0, 'empty player line');

  // --- confirmed events in one guild ---------------------------------------
  insertEvent({ type: 'player_kill', at: now - 1_000, player: 'PlayerA', target: 'PlayerB' });
  insertEvent({ type: 'player_kill', at: now - 2_000, player: 'PlayerA', target: 'Wolf', npc: 1 });
  insertEvent({ type: 'player_death', at: now - 3_000, player: 'PlayerB' });
  insertEvent({ type: 'player_connected', at: now - 4_000, player: 'PlayerA' });
  insertEvent({ type: 'player_connected', at: now - 5_000, player: 'PlayerB' });
  insertEvent({ type: 'raid_damage', at: now - 6_000, player: 'PlayerA' });
  insertEvent({ type: 'world_event', at: now - 7_000 });
  insertEvent({ type: 'admin_action', at: now - 8_000, player: 'PlayerA' });
  insertEvent({ type: 'player_kill', at: now - 8 * DAY, player: 'PlayerA', target: 'PlayerC' });

  const summary = verifiedActivitySummary(GUILD, { now });
  is(summary.kills, 1, '7-day PvP kills exclude NPC and old rows');
  is(summary.deaths, 2, '7-day deaths include the kill victim');
  is(summary.sessions, 2, '7-day sessions');
  is(summary.raidEvents, 1, '7-day raid alerts');
  is(summary.worldEvents, 1, '7-day world events');
  is(summary.adminEvents, 1, '7-day admin actions');
  is(summary.allTime.kills, 2, 'all-time PvP kills');
  is(summary.allTime.deaths, 3, 'all-time deaths');
  ok(summary.lastAt >= now - 8_000, 'last event time');

  // --- wipe and lifetime layers --------------------------------------------
  const bump = (layer, counter, extra = {}) =>
    bumpPlayerStat({ guildId: GUILD, layer, playerName: 'PlayerA', wipeKey: layer === 'wipe' ? 'wipe-1' : null, counter, at: now, ...extra });
  bump('wipe', 'kills', { streakDelta: 1 });
  bump('wipe', 'kills', { streakDelta: 1 });
  bump('wipe', 'kills', { streakDelta: 1 });
  bump('wipe', 'deaths', { resetStreak: true });
  bump('lifetime', 'kills');
  bump('lifetime', 'kills');
  bump('lifetime', 'kills');
  bump('lifetime', 'kills');
  bump('lifetime', 'kills');
  bump('lifetime', 'deaths');
  bump('lifetime', 'deaths');

  const line = playerCombatLine(GUILD, 'PlayerA');
  is(line.wipeKills, 3, 'wipe kills');
  is(line.wipeDeaths, 1, 'wipe deaths');
  is(line.wipeKd, 3, 'wipe K/D');
  is(line.lifetimeKills, 5, 'lifetime kills');
  is(line.lifetimeKd, 2.5, 'lifetime K/D');
  is(line.streak, 0, 'death resets the streak');
  is(line.bestStreak, 3, 'best streak is kept');

  const wipeTop = verifiedActivitySummary(GUILD, { now }).topWipe;
  is(wipeTop.length, 1, 'wipe board has one player');
  is(wipeTop[0].player_name, 'PlayerA', 'wipe board name');

  // --- wipe transition archives the wipe layer ------------------------------
  is(archiveWipeLayer({ guildId: GUILD, wipeKey: 'wipe-1', endedAt: now }), 1, 'one player archived');
  const afterWipe = playerCombatLine(GUILD, 'PlayerA');
  is(afterWipe.wipeKills, 0, 'wipe layer reset');
  is(afterWipe.previousKills, 3, 'previous wipe kills kept');
  is(afterWipe.lifetimeKills, 5, 'lifetime survives the reset');
  is(afterWipe.wipes, 1, 'wipe summary counted');
  is(verifiedActivitySummary(GUILD, { now }).wipes.length, 1, 'wipe summary listed');

  // --- analytics panel shows verified data and fits the limits --------------
  const analyticsCtx = {
    guildId: GUILD,
    userId: 'surface-owner',
    guild: { ownerId: 'surface-owner', name: 'Surface Test' },
    grants: new Set(['admin']),
  };
  const analytics = await analyticsPanel.render({ ctx: analyticsCtx, params: { view: 'server', timeframe: '7d' } });
  const analyticsEmbed = analytics.embeds[0].toJSON();
  const analyticsField = analyticsEmbed.fields.find((field) => field.name === 'Verified RCON activity · 7 days');
  ok(Boolean(analyticsField), 'analytics has the verified field');
  ok(String(analyticsField?.value).includes('1 PvP kills'), 'analytics shows the verified kill count');
  is(payloadLimitIssues({ embeds: [analyticsEmbed] }, 'analytics'), [], 'analytics payload limits');
  ok(!/\b\d{17,20}\b/.test(stripSafeTags(JSON.stringify(analyticsEmbed))), 'analytics shows no raw Discord id');

  // --- mod panel shows the linked player's verified line --------------------
  getDb()
    .prepare('INSERT INTO player_links (guild_id, user_id, platform, gamertag, external_id, verified_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(GUILD, 'surface-user', 'xbox', 'PlayerA', null, now);
  const mod = await modPanel.render({ ctx: { guildId: GUILD, guild: {} }, params: { targetId: 'surface-user' } });
  const modEmbed = mod.embeds[0].toJSON();
  ok(
    modEmbed.fields.some((field) => field.name.startsWith('Verified RCON activity')),
    'mod panel has the verified field',
  );
  ok(
    modEmbed.fields.some((field) => String(field.value).includes('Lifetime')),
    'mod panel shows the lifetime line',
  );
  is(payloadLimitIssues({ embeds: [modEmbed] }, 'mod'), [], 'mod payload limits');
  ok(!/\b\d{17,20}\b/.test(stripSafeTags(JSON.stringify(modEmbed))), 'mod panel shows no raw Discord id');

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testUcordSurfaces();
  closeDatabase();
  console.log(`UCORD surface test OK (${count} checks).`);
}
