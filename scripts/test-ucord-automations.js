import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { initDatabase, closeDatabase } from '../src/db/index.js';
import { getGuildSettings, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { automationSentCounts, countAutomationRuns } from '../src/db/repositories/ucord-automations.js';
import { listRaidHistory, worldEventCounts } from '../src/db/repositories/ucord-intel.js';
import { saveStatsChannelName } from '../src/db/repositories/player-stats.js';
import { processUcordEvent, recordTelemetryEvent } from '../src/services/ucord-service.js';
import {
  automationConfig,
  handleServerStatusAutomation,
  handleUcordAutomations,
  UCORD_AUTOMATION_RULES,
} from '../src/services/ucord-automations.js';
import { RconManager } from '../src/services/rcon/manager.js';
import { TelemetryRouter } from '../src/services/rcon/telemetry.js';
import serverPanel from '../src/panels/server.js';
import automationsPanel from '../src/panels/automations.js';
import automationsComponent from '../src/components/automations.js';
import { payloadLimitIssues } from '../src/ui/limits.js';

/**
 * Offline checks for Phase 7 intel and Phase 8 automations.
 *
 * A fake Discord client records every send. No RCON connection is opened, and
 * every event is a confirmed console line with a fixed id, so the duplicate and
 * cooldown guards can be tested exactly.
 */

const GUILD = 'ucord-automation-guild';
const KILL_CHANNEL = '300000000000000401';
const RAID_CHANNEL = '300000000000000402';
const WORLD_CHANNEL = '300000000000000403';
const HEALTH_CHANNEL = '300000000000000404';

let seq = 0;
let clock = 1_800_000_000_000;

function ucordEvent(type, overrides = {}) {
  seq += 1;
  return {
    eventId: `auto-${type}-${seq}`,
    guildId: GUILD,
    serverId: 'server-1',
    type,
    source: 'rcon_line',
    verification: 'confirmed',
    playerName: 'Alpha',
    targetPlayerName: null,
    occurredAt: clock,
    payload: {},
    ...overrides,
  };
}

export async function testUcordAutomations() {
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

  const sent = [];
  // A guild channel found by name, used when no channel id is configured.
  const namedChannels = [
    {
      id: '400000000000000901',
      name: 'raid-alerts',
      isTextBased: () => true,
      send: async (payload) => sent.push({ channelId: '400000000000000901', payload }),
    },
  ];
  const client = {
    channels: {
      fetch: async (id) => ({
        id,
        send: async (payload) => sent.push({ channelId: String(id), payload }),
      }),
    },
    guilds: {
      fetch: async () => ({ channels: { cache: { find: (fn) => namedChannels.find(fn) } } }),
    },
  };

  const enable = (ruleId, channelId) =>
    patchGuildSetting(GUILD, `ucord.automations.${ruleId}.channelId`, channelId, { actorId: 'admin' });
  const toggle = (ruleId, enabled) =>
    patchGuildSetting(GUILD, `ucord.automations.${ruleId}.enabled`, enabled, { actorId: 'admin' });

  /** Runs one event through the real pipeline and awaits its async steps. */
  const runEvent = async (event, options = {}) => {
    // The automation clock follows the event, so the cooldown test does not
    // need to wait five real minutes.
    const result = processUcordEvent(event, { client, now: event.occurredAt, ...options });
    await result.automations;
    return result;
  };

  const embeds = (entry) => entry.payload.embeds?.[0]?.toJSON?.() ?? entry.payload.embeds?.[0] ?? {};
  const textOf = (entry) => JSON.stringify(embeds(entry));

  // --- killstreak announcements ------------------------------------------
  await enable('killstreak', KILL_CHANNEL);
  await toggle('killstreak', true);
  await toggle('raidDamage', false);

  let streakKill = null;
  for (let count = 1; count <= 15; count += 1) {
    clock += 1_000;
    const before = sent.length;
    streakKill = ucordEvent('player_kill', { targetPlayerName: 'Bravo' });
    await runEvent(streakKill);
    if ([5, 10, 15].includes(count)) {
      is(sent.length, before + 1, `no killstreak post at ${count}`);
      const last = sent.at(-1);
      ok(last && last.channelId === KILL_CHANNEL, `killstreak ${count} used the wrong channel`);
      ok(textOf(last).includes(`**${count} kill**`), `killstreak ${count} text is wrong`);
    } else {
      is(sent.length, before, `a killstreak post fired at ${count} kills`);
    }
  }
  is(sent.length, 3, 'killstreak milestones did not fire once each');

  // A replayed event id is refused even when the rule is called directly.
  await handleUcordAutomations(streakKill, { client, now: clock });
  is(sent.length, 3, 'a replayed killstreak event posted again');

  // NPC kills never post a killstreak.
  await runEvent(ucordEvent('player_kill', { targetPlayerName: 'Wolf', payload: { npc: true } }));
  is(sent.length, 3, 'an NPC kill posted a killstreak');

  // --- raid damage: cooldown, dedupe and inferred risk --------------------
  sent.length = 0;
  await toggle('raidDamage', true);
  await enable('raidDamage', RAID_CHANNEL);

  const raid = ucordEvent('raid_damage', {
    targetPlayerName: 'Bravo',
    payload: { damage: 250, structure: 'Stone Wall', ownerOnline: false },
  });
  const raidRun = await runEvent(raid);
  is(raidRun.intel?.kind, 'raid', 'raid damage was not logged to raid history');
  is(listRaidHistory(GUILD, 5).length, 1, 'raid history row is missing');
  is(sent.length, 1, 'raid alert was not posted');
  ok(textOf(sent[0]).includes('250'), 'raid alert lost the printed damage');
  ok(textOf(sent[0]).includes('Stone Wall'), 'raid alert lost the printed structure');
  ok(textOf(sent[0]).includes('Inferred'), 'offline risk is not labelled inferred');
  ok(textOf(sent[0]).includes('offline'), 'the offline risk note has no wording');
  ok(!textOf(sent[0]).includes('Grid'), 'raid alert invented a grid');

  // A second hit inside five minutes is stored but not posted.
  clock += 60_000;
  await runEvent(ucordEvent('raid_damage', { targetPlayerName: 'Bravo', payload: { damage: 400 } }));
  is(sent.length, 1, 'a raid alert ignored the five minute cooldown');
  is(listRaidHistory(GUILD, 5).length, 2, 'a cooled raid hit was not logged');

  // The same event id never sends twice.
  await handleUcordAutomations(raid, { client, now: clock });
  is(sent.length, 1, 'a replayed raid event posted again');

  // After the cooldown, the next hit posts again.
  clock += 301_000;
  await runEvent(ucordEvent('raid_damage', { targetPlayerName: 'Bravo', payload: { damage: 90 } }));
  is(sent.length, 2, 'the raid cooldown did not expire');

  // --- world events: counters and opt-in alert ---------------------------
  sent.length = 0;
  await toggle('worldEvent', true);
  await enable('worldEvent', WORLD_CHANNEL);

  clock += 1_000;
  const chinook = ucordEvent('world_event', { payload: { subject: 'Chinook' } });
  const chinookRun = await runEvent(chinook);
  is(chinookRun.intel?.kind, 'world', 'world event was not recorded');
  is(sent.length, 1, 'world event alert was not posted');
  ok(textOf(sent[0]).includes('Chinook'), 'world alert lost the printed subject');
  is(worldEventCounts(GUILD).total, 1, 'world counter did not grow');

  clock += 61_000;
  await runEvent(ucordEvent('world_event', { payload: { subject: 'Cargo Ship' } }));
  is(worldEventCounts(GUILD).total, 2, 'a second world event was not counted');
  const counters = worldEventCounts(GUILD).subjects;
  ok(counters.some((row) => row.subject === 'Chinook' && row.count === 1), 'Chinook counter is wrong');
  ok(counters.some((row) => row.subject === 'Cargo Ship' && row.count === 1), 'Cargo counter is wrong');

  // Inferred lines are not facts: no row and no alert.
  clock += 61_000;
  const inferred = await runEvent(
    ucordEvent('world_event', { source: 'inferred', verification: 'inferred', payload: { subject: 'Bradley' } }),
  );
  is(inferred.intel, null, 'an inferred world event was stored');
  is(worldEventCounts(GUILD).total, 2, 'an inferred world event changed the counter');
  is(sent.length, 2, 'an inferred world event posted an alert');

  // A disabled rule keeps counting but sends nothing.
  await toggle('worldEvent', false);
  clock += 61_000;
  await runEvent(ucordEvent('world_event', { payload: { subject: 'Patrol Helicopter' } }));
  is(sent.length, 2, 'a disabled world rule posted');
  is(worldEventCounts(GUILD).total, 3, 'a disabled world rule stopped the counter');

  // --- RCON disconnect and reconnect ------------------------------------
  sent.length = 0;
  await toggle('serverDisconnect', true);
  await enable('serverDisconnect', HEALTH_CHANNEL);
  await toggle('serverReconnect', true);
  await enable('serverReconnect', HEALTH_CHANNEL);

  const offlineAt = clock + 1_000;
  await handleServerStatusAutomation({
    guildId: GUILD,
    serverId: 'server-1',
    serverLabel: 'Main',
    status: 'offline',
    at: offlineAt,
    client,
    now: offlineAt,
  });
  is(sent.length, 1, 'disconnect alert was not posted');
  ok(textOf(sent[0]).includes('disconnected'), 'disconnect alert has the wrong text');
  ok(!textOf(sent[0]).includes('%'), 'disconnect alert invented an uptime figure');

  // The same state change is one alert.
  await handleServerStatusAutomation({
    guildId: GUILD,
    serverId: 'server-1',
    serverLabel: 'Main',
    status: 'offline',
    at: offlineAt,
    client,
    now: offlineAt,
  });
  is(sent.length, 1, 'a repeated disconnect state posted again');

  await handleServerStatusAutomation({
    guildId: GUILD,
    serverId: 'server-1',
    serverLabel: 'Main',
    status: 'online',
    at: offlineAt + 60_000,
    client,
    now: offlineAt + 60_000,
  });
  is(sent.length, 2, 'reconnect alert was not posted');
  ok(textOf(sent[1]).includes('reconnected'), 'reconnect alert has the wrong text');
  ok(textOf(sent[1]).includes('may have restarted'), 'reconnect alert does not say the console may have restarted');

  // Every send is an embed with mentions off. A rule never sends raw commands.
  ok(
    sent.every((entry) => entry.payload.embeds?.length === 1 && entry.payload.content === undefined),
    'an automation sent plain content instead of one embed',
  );
  ok(
    sent.every((entry) => entry.payload.allowedMentions?.parse?.length === 0),
    'an automation allowed mentions',
  );

  // --- panel controls ----------------------------------------------------
  const panel = await automationsPanel.render({ ctx: { guildId: GUILD, guild: { id: GUILD } }, params: {} });
  const panelText = JSON.stringify(panel);
  ok(panelText.includes('Automations & Alerts'), 'automations panel title is missing');
  ok(panelText.includes('automations:toggle'), 'automations panel has no toggle buttons');
  ok(panelText.includes('automations:test'), 'automations panel has no test buttons');

  // Discord refuses a row with more than 5 controls or a message with more
  // than 5 rows. Opening one rule adds a select and its own buttons.
  const editing = await automationsPanel.render({
    ctx: { guildId: GUILD, guild: { id: GUILD } },
    params: { rule: 'killstreak' },
  });
  ok(editing.components.length <= 5, 'the automations panel has too many rows');
  for (const actionRow of editing.components) {
    ok(actionRow.components.length <= 5, 'an automations row has too many controls');
  }
  is(payloadLimitIssues(editing, 'automations killstreak'), [], 'the automations edit view breaks a Discord limit');
  ok(panelText.includes('Confirmed RCON sources only'), 'automations panel hides the source rule');

  const server = await serverPanel.render({ ctx: { guildId: GUILD, guild: { id: GUILD } } });
  const serverText = JSON.stringify(server);
  ok(serverText.includes('Automations'), 'server panel has no automations button');
  ok(serverText.includes('Raid history'), 'server panel has no raid history');

  // Toggle, channel save and clear all edit the same settings path.
  const componentCtx = {
    guildId: GUILD,
    userId: 'admin',
    guild: { id: GUILD, channels: { fetch: async (id) => ({ id }) } },
    client: {
      channels: {
        fetch: async (id) => ({ id: String(id), send: async (payload) => sent.push({ channelId: String(id), payload }) }),
      },
    },
    args: [],
    panel: async (id, params) => ({ id, params }),
    modal: async (builder) => ({ modal: builder }),
  };

  const toggled = await automationsComponent.execute({ ...componentCtx, args: ['toggle', 'worldEvent'] });
  is(getGuildSettings(GUILD).ucord.automations.worldEvent.enabled, true, 'toggle did not turn the rule on');
  ok(toggled.params.notice.includes('on'), 'toggle notice is wrong');

  const saved = await automationsComponent.execute({
    ...componentCtx,
    args: ['channelsave', 'worldEvent'],
    values: ['300000000000000499'],
  });
  is(
    getGuildSettings(GUILD).ucord.automations.worldEvent.channelId,
    '300000000000000499',
    'channel save did not store the id',
  );
  ok(JSON.stringify(saved).includes('posts in'), 'channel save has no notice');

  await automationsComponent.execute({ ...componentCtx, args: ['clear', 'worldEvent'] });
  is(getGuildSettings(GUILD).ucord.automations.worldEvent.channelId, null, 'clear did not remove the channel');

  // A stats channel is view only: its stored id is ignored and save/test refuse it.
  const statsChannelId = '300000000000000498';
  saveStatsChannelName({ channelId: statsChannelId, guildId: GUILD, scope: 'regional', base: 'players-queue' });
  patchGuildSetting(GUILD, 'ucord.automations.worldEvent.channelId', statsChannelId, { actorId: 'admin' });
  is(
    automationConfig(getGuildSettings(GUILD)).worldEvent.channelId,
    null,
    'a stats channel id was kept as an alert target',
  );
  let statsDenied = null;
  try {
    await automationsComponent.execute({
      ...componentCtx,
      guild: { id: GUILD, channels: { fetch: async (id) => ({ id, name: 'players-queue' }) } },
      args: ['channelsave', 'worldEvent'],
      values: [statsChannelId],
    });
  } catch (error) {
    statsDenied = error.message;
  }
  ok(/view only/i.test(statsDenied ?? ''), 'a stats channel was accepted as an alert target');
  patchGuildSetting(GUILD, 'ucord.automations.worldEvent.channelId', null, { actorId: 'admin' });

  // --- test alert ---------------------------------------------------------
  // A rule with no channel must refuse the test and say why.
  let denied = null;
  try {
    await automationsComponent.execute({ ...componentCtx, args: ['test', 'worldEvent'] });
  } catch (error) {
    denied = error.message;
  }
  ok(/channel/i.test(denied ?? ''), 'a test alert without a channel sent anyway');

  await automationsComponent.execute({
    ...componentCtx,
    args: ['channelsave', 'worldEvent'],
    values: ['300000000000000499'],
  });
  sent.length = 0;
  const runsBefore = countAutomationRuns(GUILD);
  const raidsBefore = listRaidHistory(GUILD, 50).length;
  const worldBefore = worldEventCounts(GUILD).total;
  const sentCountsBefore = JSON.stringify(automationSentCounts(GUILD));

  const testResult = await automationsComponent.execute({ ...componentCtx, args: ['test', 'worldEvent'] });
  is(sent.length, 1, 'the test alert did not send once');
  is(sent[0].channelId, '300000000000000499', 'the test alert used the wrong channel');
  ok(textOf(sent[0]).includes('Test'), 'the test alert is not labelled as a test');
  ok(textOf(sent[0]).includes('nothing was stored'), 'the test alert does not say that nothing was stored');
  ok(JSON.stringify(testResult).includes('Test alert sent'), 'the test alert has no notice');
  is(countAutomationRuns(GUILD), runsBefore, 'the test alert wrote an automation run');
  is(JSON.stringify(automationSentCounts(GUILD)), sentCountsBefore, 'the test alert bumped the sent count');
  is(listRaidHistory(GUILD, 50).length, raidsBefore, 'the test alert wrote raid history');
  is(worldEventCounts(GUILD).total, worldBefore, 'the test alert wrote a world event');

  // --- channel fallback ---------------------------------------------------
  // The raid rule is on by default, so it falls back to the killfeed channel
  // instead of staying silent with no channel.
  patchGuildSetting(GUILD, 'channels.killfeed', KILL_CHANNEL, { actorId: 'admin' });
  patchGuildSetting(GUILD, 'ucord.automations.raidDamage.channelId', null, { actorId: 'admin' });
  const raidConfig = automationConfig(getGuildSettings(GUILD)).raidDamage;
  is(raidConfig.channel, KILL_CHANNEL, 'the raid rule did not fall back to the killfeed channel');
  is(raidConfig.channelSource, 'default', 'the raid fallback is not marked as a default');

  // A picked channel always wins over the fallback.
  await enable('raidDamage', RAID_CHANNEL);
  const pickedConfig = automationConfig(getGuildSettings(GUILD)).raidDamage;
  is(pickedConfig.channel, RAID_CHANNEL, 'a picked raid channel did not win over the fallback');
  is(pickedConfig.channelSource, 'rule', 'a picked raid channel is not marked as a rule channel');

  // A rule with no channel id is named at the top of the panel.
  patchGuildSetting(GUILD, 'ucord.automations.serverReconnect.channelId', null, { actorId: 'admin' });
  const warnPanel = JSON.stringify(await automationsPanel.render({ ctx: { guildId: GUILD, guild: { id: GUILD } }, params: {} }));
  ok(warnPanel.includes('Channel checks'), 'the panel has no channel checks field');
  ok(warnPanel.includes('RCON reconnect alerts'), 'the channel check does not name the rule');
  ok(warnPanel.includes('look for a channel by name'), 'the channel check does not explain the name lookup');
  await enable('serverReconnect', HEALTH_CHANNEL);

  // Every rule stays visible: the rules field must not cut the last ones.
  for (const rule of UCORD_AUTOMATION_RULES) {
    ok(warnPanel.includes(rule.label), `the rules field hides ${rule.label}`);
  }

  // --- killstreak scope ---------------------------------------------------
  const killConfig = () => automationConfig(getGuildSettings(GUILD)).killstreak;
  is(killConfig().layer, 'wipe', 'the killstreak rule does not count the wipe by default');

  const scopePanel = JSON.stringify(
    await automationsPanel.render({ ctx: { guildId: GUILD, guild: { id: GUILD } }, params: { rule: 'killstreak' } }),
  );
  ok(scopePanel.includes('wipe streak'), 'the panel does not show the wipe scope');
  ok(scopePanel.includes('automations:layer'), 'the panel has no streak scope button');

  const layerResult = await automationsComponent.execute({ ...componentCtx, args: ['layer', 'killstreak'] });
  is(getGuildSettings(GUILD).ucord.automations.killstreak.layer, 'lifetime', 'the layer button did not save');
  ok(JSON.stringify(layerResult).includes('lifetime'), 'the layer button has no notice');
  is(killConfig().layer, 'lifetime', 'the lifetime scope was not read back');

  const lifetimePanel = JSON.stringify(
    await automationsPanel.render({ ctx: { guildId: GUILD, guild: { id: GUILD } }, params: { rule: 'killstreak' } }),
  );
  ok(lifetimePanel.includes('lifetime streak'), 'the panel does not show the lifetime scope');

  // A fresh player posts at 5 kills while the lifetime scope is set.
  sent.length = 0;
  for (let count = 1; count <= 5; count += 1) {
    clock += 1_000;
    await runEvent(ucordEvent('player_kill', { playerName: 'Lima', targetPlayerName: 'Bravo' }));
  }
  is(sent.length, 1, 'a lifetime killstreak did not post at 5 kills');
  ok(textOf(sent[0]).includes('5 kill'), 'the lifetime killstreak text is wrong');
  ok((automationSentCounts(GUILD).killstreak?.sent ?? 0) >= 1, 'a real alert did not bump the sent count');

  // --- configurable milestones -------------------------------------------
  is(killConfig().milestones.join(','), '5,10,15', 'the default milestones are wrong');

  const opened = await automationsComponent.execute({ ...componentCtx, args: ['milestones', 'killstreak'] });
  ok(Boolean(opened?.modal), 'the milestones button did not open a form');

  const savedMilestones = await automationsComponent.execute({
    ...componentCtx,
    args: ['milestones', 'killstreak'],
    isModal: true,
    option: () => '3, 7',
  });
  is(getGuildSettings(GUILD).ucord.automations.killstreak.milestones.join(','), '3,7', 'the milestones were not saved');
  ok(JSON.stringify(savedMilestones).includes('3, 7'), 'the milestones notice is wrong');

  sent.length = 0;
  for (let count = 1; count <= 3; count += 1) {
    clock += 1_000;
    await runEvent(ucordEvent('player_kill', { playerName: 'Mike', targetPlayerName: 'Bravo' }));
  }
  is(sent.length, 1, 'a custom milestone did not post at 3 kills');

  for (let count = 4; count <= 5; count += 1) {
    clock += 1_000;
    await runEvent(ucordEvent('player_kill', { playerName: 'Mike', targetPlayerName: 'Bravo' }));
  }
  is(sent.length, 1, 'a removed milestone still posted at 5 kills');

  // --- channel found by name ---------------------------------------------
  // No raid channel id anywhere: the rule uses #raid-alerts by name.
  patchGuildSetting(GUILD, 'ucord.automations.raidDamage.channelId', null, { actorId: 'admin' });
  patchGuildSetting(GUILD, 'channels.killfeed', null, { actorId: 'admin' });
  clock += 301_000;
  sent.length = 0;
  await runEvent(ucordEvent('raid_damage', { targetPlayerName: 'Bravo', payload: { damage: 120 } }));
  is(sent.length, 1, 'the raid rule did not use a channel found by name');
  is(sent[0].channelId, '400000000000000901', 'the raid rule used the wrong named channel');
  ok((automationSentCounts(GUILD).raidDamage?.sent ?? 0) >= 1, 'the named-channel send was not counted');

  is(countAutomationRuns(GUILD) > 0, true, 'no automation run was logged');

  // The telemetry bridge keeps the printed structure and the inferred owner
  // state in the stored payload. Neither value is guessed here.
  const telemetry = recordTelemetryEvent(
    { id: 'server-telemetry', label: 'Main' },
    {
      kind: 'damage',
      guildId: 'ucord-automation-telemetry',
      attacker: { name: 'Alpha' },
      owner: { name: 'Bravo' },
      structure: 'Stone Wall',
      damage: 75,
      ownerOnline: false,
      at: Date.now(),
      raw: 'Stone Wall took 75 damage from Alpha (owned by Bravo)',
    },
  );
  is(telemetry.event?.payload?.structure, 'Stone Wall', 'telemetry dropped the printed structure');
  is(telemetry.event?.payload?.ownerOnline, false, 'telemetry dropped the owner online state');
  is(telemetry.event?.payload?.damage, 75, 'telemetry dropped the printed damage');
  is(telemetry.event?.serverId, 'server-telemetry', 'telemetry lost the server id');

  // --- owner online check ------------------------------------------------
  // A list that never arrived must stay unknown, and one server's list must
  // not speak for another server in the same guild.
  const manager = new RconManager({ client: null });
  is(manager.playerOnlineState('owner-a', 'Bravo'), null, 'an unseen list claimed an owner was offline');

  manager.ingestPlayerList('owner-a', '[{"DisplayName":"Bravo"}]');
  is(manager.playerOnlineState('owner-a', 'bravo'), true, 'the owner check missed a listed player');
  is(manager.playerOnlineState('owner-a', 'Alpha'), false, 'the owner check missed an unlisted player');
  is(manager.playerOnlineState('owner-b', 'Bravo'), null, 'a second server reported a list it never printed');

  const router = new TelemetryRouter({ client: null, rconManager: manager });
  const listed = {
    kind: 'damage',
    guildId: 'ucord-owner-check',
    attacker: { name: 'Alpha' },
    owner: { name: 'Bravo' },
    damage: 50,
    at: Date.now(),
  };
  await router.handle({ serverId: 'owner-a', label: 'Main', guildId: 'ucord-owner-check' }, listed);
  is(listed.ownerOnline, true, 'the router lost the owner online state');

  // A new event object, because the router writes the state onto the event.
  const unseen = {
    kind: 'damage',
    guildId: 'ucord-owner-check',
    attacker: { name: 'Alpha' },
    owner: { name: 'Charlie' },
    damage: 50,
    at: Date.now() + 1,
  };
  await router.handle({ serverId: 'owner-b', label: 'Alt', guildId: 'ucord-owner-check' }, unseen);
  ok(!('ownerOnline' in unseen), 'the router guessed an owner was offline with no list');

  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const count = await testUcordAutomations();
  closeDatabase();
  console.log(`UCORD automation test OK (${count} checks).`);
}
