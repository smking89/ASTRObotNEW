import { ensureGuild, getGuildSettings } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { createTeam } from '../src/db/repositories/teams.js';
import { getDb } from '../src/db/index.js';
import { RCON_COMMAND_DELAY_MS } from '../src/services/rcon/client.js';
import {
  NODE_SHAPES,
  SIZE_PRESETS,
  buildNodeFormationPoints,
  clearNodeZones,
  createNodeZone,
  createPendingNodeOneOff,
  executeNodeSpawn,
  getNodeZone,
  listNodeZones,
  removeNodeZone,
  resetNodeZoneTimers,
  setNodeZoneNodeTypes,
  spawnDueNodeZones,
  spawnNodeOneOff,
  updateNodeZone,
} from '../src/services/node-spawner-service.js';
import {
  PANIC_PHRASES,
  RESERVED_RF_FREQUENCIES,
  cooldownRemaining,
  claimRaidKit,
  generateRfCode,
  getRaidAlertConfig,
  getRaidProfile,
  handleRaidAlertChat,
  linkRfAlert,
  listTrustedIds,
  parseActiveRfFrequencies,
  parseTrustedIds,
  probeActiveRfFrequencies,
  pollRaidRadar,
  pollRfAlerts,
  setBaseRadar,
  setTrustedPlayers,
  togglePanic,
  updateRaidAlertConfig,
} from '../src/services/raid-alert-service.js';

const NODE_GUILD = '910000000000000011';
const NODE_USER = '210000000000000011';
const RAID_GUILD = '910000000000000021';
const RAID_OWNER = '210000000000000021';
const RAID_ENEMY = '210000000000000022';
const RAID_TRUSTED = '210000000000000023';
const ROLE_ID = '310000000000000021';
const RAID_CHANNEL_ID = '410000000000000021';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function embedTitle(embed) {
  const json = typeof embed?.toJSON === 'function' ? embed.toJSON() : embed?.data ?? embed;
  return json?.title ?? '';
}

function embedDescription(embed) {
  const json = typeof embed?.toJSON === 'function' ? embed.toJSON() : embed?.data ?? embed;
  return json?.description ?? '';
}

function embedFields(embed) {
  const json = typeof embed?.toJSON === 'function' ? embed.toJSON() : embed?.data ?? embed;
  return json?.fields ?? [];
}

export async function testRaidAndNodes({ ok, okAsync, makeCtx, registry }) {
  ensureGuild({ id: NODE_GUILD, name: 'Node Smoke Guild' });
  ensureGuild({ id: RAID_GUILD, name: 'Raid Smoke Guild' });

  ok('RCON queue keeps the strict 200ms delay', RCON_COMMAND_DELAY_MS === 200);
  ok(
    'node spawner commands are mapped onto existing slash commands',
    Boolean(registry.commands.get('zone')) &&
      Boolean(registry.commands.get('clearzones')) &&
      Boolean(registry.commands.get('spawn')) &&
      !registry.commands.get('nodezone') &&
      !registry.commands.get('nodespawner') &&
      Boolean(registry.commands.get('admin-scope')) &&
      Boolean(registry.commands.get('journey')) &&
      Boolean(registry.commands.get('passport')) &&
      Boolean(registry.commands.get('missions')) &&
      Boolean(registry.commands.get('season')) &&
      Boolean(registry.commands.get('seasonleaderboard')) &&
      registry.commands.size === 100,
  );

  const zoneJson = registry.commands.get('zone').data;
  const addSub = zoneJson.options.find((entry) => entry.name === 'add');
  const addOptionNames = (addSub?.options ?? []).map((entry) => entry.name);
  ok(
    '/zone add has node zone options and the legacy staff zone options',
    ['zone_name', 'shape', 'size', 'interval_minutes', 'announce_in_chat', 'name', 'mode', 'x', 'z', 'radius'].every((name) =>
      addOptionNames.includes(name),
    ),
  );
  const spawnJson = registry.commands.get('spawn').data;
  const spawnOptionNames = spawnJson.options.map((entry) => entry.name);
  ok(
    '/spawn has named node zone and one-off shape/size options',
    ['node_zone', 'shape', 'size'].every((name) => spawnOptionNames.includes(name)),
  );
  const clearJson = registry.commands.get('clearzones').data;
  const clearOptionNames = clearJson.options.map((entry) => entry.name);
  ok(
    '/clearzones can reset node timers or remove node zones',
    clearOptionNames.includes('reset_node_timers') && clearOptionNames.includes('node_zones'),
  );
  ok(
    'new components and panel are registered for raid alerts and node spawners',
    Boolean(registry.components.get('raid')) &&
      Boolean(registry.components.get('nodezone')) &&
      Boolean(registry.components.get('nodezones')) &&
      Boolean(registry.panels.get('node-spawners')),
  );

  await okAsync('node size presets cover all shapes and tiers', async () => {
    const anchor = { x: 100, y: 50, z: 200 };
    for (const size of Object.keys(SIZE_PRESETS)) {
      const preset = SIZE_PRESETS[size];
      assert(preset.radius > 0 && preset.spacing > 0 && preset.layers > 0, 'preset values missing');
      for (const shape of NODE_SHAPES) {
        const points = buildNodeFormationPoints({ shape, size, anchor, rng: () => 0.5 });
        assert(points.length > 0, `${shape}/${size} made no points`);
        assert(
          points.every((point) => [point.x, point.y, point.z].every(Number.isFinite)),
          `${shape}/${size} made a bad point`,
        );
      }
    }
    const counts = {};
    for (const size of ['SMALL', 'MEDIUM', 'LARGE']) {
      counts[size] = {
        single: buildNodeFormationPoints({ shape: 'SINGLE', size, anchor }).length,
        grid: buildNodeFormationPoints({ shape: 'GRID', size, anchor }).length,
        line: buildNodeFormationPoints({ shape: 'LINE', size, anchor }).length,
        wall: buildNodeFormationPoints({ shape: 'WALL', size, anchor }).length,
        cylinder: buildNodeFormationPoints({ shape: 'CYLINDER', size, anchor }).length,
        dome: buildNodeFormationPoints({ shape: 'DOME', size, anchor }).length,
      };
    }
    assert(counts.SMALL.single === 1 && counts.MEDIUM.single === 3 && counts.LARGE.single === 5, 'SINGLE stack counts wrong');
    assert(counts.SMALL.grid === 9 && counts.MEDIUM.grid === 25 && counts.LARGE.grid === 49, 'GRID counts wrong');
    assert(counts.SMALL.wall === 10 && counts.MEDIUM.wall === 32 && counts.LARGE.wall === 54, 'WALL counts wrong');
    assert(counts.SMALL.cylinder === 10 && counts.MEDIUM.cylinder === 28 && counts.LARGE.cylinder === 54, 'CYLINDER counts wrong');
    assert(counts.SMALL.dome >= 8 && counts.SMALL.dome <= 12, `SMALL DOME count wrong: ${counts.SMALL.dome}`);
    assert(counts.MEDIUM.dome >= 24 && counts.MEDIUM.dome <= 32, `MEDIUM DOME count wrong: ${counts.MEDIUM.dome}`);
    assert(counts.LARGE.dome >= 50 && counts.LARGE.dome <= 65, `LARGE DOME count wrong: ${counts.LARGE.dome}`);

    const single = buildNodeFormationPoints({ shape: 'SINGLE', size: 'MEDIUM', anchor });
    assert(Math.abs(single[1].y - (anchor.y + 1.5)) < 0.001 && Math.abs(single[2].y - (anchor.y + 3)) < 0.001, 'SINGLE y stack wrong');

    const radiusPoints = buildNodeFormationPoints({ shape: 'RADIUS', size: 'SMALL', anchor, rng: () => 0.99 });
    assert(
      radiusPoints.every((point) => Math.hypot(point.x - anchor.x, point.z - anchor.z) <= SIZE_PRESETS.SMALL.radius + 0.01),
      'RADIUS point left the circle',
    );
    const ringPoints = buildNodeFormationPoints({ shape: 'RING', size: 'MEDIUM', anchor });
    assert(
      ringPoints.every((point) => Math.abs(Math.hypot(point.x - anchor.x, point.z - anchor.z) - SIZE_PRESETS.MEDIUM.radius) < 0.05),
      'RING radius is not constant',
    );
    const grid = buildNodeFormationPoints({ shape: 'GRID', size: 'SMALL', anchor });
    const xs = grid.map((point) => point.x);
    const zs = grid.map((point) => point.z);
    assert(
      Math.abs(xs.reduce((a, b) => a + b, 0) / xs.length - anchor.x) < 0.001 &&
        Math.abs(zs.reduce((a, b) => a + b, 0) / zs.length - anchor.z) < 0.001,
      'GRID is not centered',
    );
    const cylinder = buildNodeFormationPoints({ shape: 'CYLINDER', size: 'SMALL', anchor });
    const firstRingY = cylinder[0].y;
    const secondRingY = cylinder[5].y;
    assert(Math.abs(secondRingY - firstRingY - 1.5) < 0.001, 'CYLINDER layers do not stack by 1.5m');
    const dome = buildNodeFormationPoints({ shape: 'DOME', size: 'SMALL', anchor });
    const top = dome[dome.length - 1];
    assert(Math.abs(top.y - (anchor.y + SIZE_PRESETS.SMALL.radius)) < 0.01, 'DOME top cap is wrong');
    const wall = buildNodeFormationPoints({ shape: 'WALL', size: 'SMALL', anchor });
    assert(Math.abs(wall[5].y - (anchor.y + 1.5)) < 0.001, 'WALL layers do not stack by 1.5m');
  });

  await okAsync('node zones save, update, reset and remove', async () => {
    clearNodeZones(NODE_GUILD);
    const anchor = { x: 120, y: 45, z: 330 };
    const zone = createNodeZone({
      guildId: NODE_GUILD,
      name: 'Sulfur_Cylinder',
      shape: 'CYLINDER',
      size: 'SMALL',
      intervalMinutes: 30,
      announceInChat: false,
      anchor,
      createdBy: NODE_USER,
      now: 1_000_000,
    });
    assert(zone.name === 'Sulfur_Cylinder' && zone.allowedNodeTypes.length === 0, 'new zone was not saved empty');
    assert(Boolean(getNodeZone(NODE_GUILD, 'sulfur_cylinder')), 'node zone lookup by name failed');
    const typed = setNodeZoneNodeTypes(NODE_GUILD, zone.id, ['stone-ore', 'sulfur-ore', 'metal-ore', 'bogus']);
    assert(typed.allowedNodeTypes.length === 3 && !typed.allowedNodeTypes.includes('bogus'), 'node type filter failed');
    const updated = updateNodeZone(NODE_GUILD, zone.id, { size: 'LARGE', intervalMinutes: 45, enabled: false });
    assert(updated.size === 'LARGE' && updated.intervalMinutes === 45 && !updated.enabled, 'node zone update failed');
    assert(listNodeZones(NODE_GUILD).length === 1, 'node zone list failed');
    assert(resetNodeZoneTimers(NODE_GUILD, 2_000_000) === 1, 'node timer reset count failed');
    assert(Number(getNodeZone(NODE_GUILD, zone.id).next_spawn_at) === 2_000_000 + 45 * 60_000, 'node timer reset target wrong');
    let duplicate = false;
    try {
      createNodeZone({ guildId: NODE_GUILD, name: 'Sulfur_Cylinder', shape: 'DOME', size: 'SMALL', anchor });
    } catch {
      duplicate = true;
    }
    assert(duplicate, 'duplicate zone name was accepted');
    assert(removeNodeZone(NODE_GUILD, zone.id), 'removeNodeZone failed');
    assert(listNodeZones(NODE_GUILD).length === 0, 'node zone was not removed');
  });

  await okAsync('node spawns use the 200ms queue and only valid console node entities', async () => {
    clearNodeZones(NODE_GUILD);
    const base = 5_000_000;
    const zone = createNodeZone({
      guildId: NODE_GUILD,
      name: 'Quarry_Grid',
      shape: 'GRID',
      size: 'SMALL',
      intervalMinutes: 10,
      announceInChat: false,
      allowedNodeTypes: ['stone-ore', 'metal-ore', 'sulfur-ore'],
      anchor: { x: 10, y: 20, z: 30 },
      now: base,
    });
    const commands = [];
    const connection = {
      connected: true,
      async request(command) {
        commands.push(command);
        return 'ok';
      },
    };
    const rconManager = { connectionFor: (guildId) => (guildId === NODE_GUILD ? connection : null) };
    const due = await spawnDueNodeZones({ rconManager, now: base + 10 * 60_000 + 1, rng: () => 0.1 });
    assert(due.length === 1, 'scheduler did not pick up the due zone');
    assert(commands.length === 9, `GRID SMALL sent ${commands.length} commands instead of 9`);
    assert(
      commands.every((command) => /^entity\.spawn (stone-ore|metal-ore|sulfur-ore) -?\d+(\.\d+)?,-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(command)),
      `bad node spawn command: ${commands.find((command) => !/^entity\.spawn (stone-ore|metal-ore|sulfur-ore)/.test(command)) ?? ''}`,
    );
    const after = getNodeZone(NODE_GUILD, zone.id);
    assert(after.spawn_count === 1 && after.last_spawn_at === base + 10 * 60_000 + 1, 'spawn run was not recorded');
    assert(
      Number(after.next_spawn_at) === base + 10 * 60_000 + 1 + 10 * 60_000,
      'next spawn time was not advanced by the interval',
    );
    commands.length = 0;
    updateNodeZone(NODE_GUILD, zone.id, { enabled: false });
    const disabledRun = await spawnDueNodeZones({ rconManager, now: base + 60 * 60_000 });
    assert(disabledRun.length === 0 && commands.length === 0, 'disabled zone still spawned');

    const emptyZone = createNodeZone({
      guildId: NODE_GUILD,
      name: 'Empty_Types',
      shape: 'SINGLE',
      size: 'SMALL',
      intervalMinutes: 5,
      anchor: { x: 1, y: 2, z: 3 },
      now: base,
    });
    updateNodeZone(NODE_GUILD, emptyZone.id, { enabled: true });
    const dueLater = createNodeZone({
      guildId: NODE_GUILD,
      name: 'Later_Zone',
      shape: 'SINGLE',
      size: 'SMALL',
      intervalMinutes: 10,
      announceInChat: false,
      allowedNodeTypes: ['stone-ore'],
      anchor: { x: 4, y: 5, z: 6 },
      now: base,
    });
    commands.length = 0;
    const afterEmpty = await spawnDueNodeZones({ rconManager, now: base + 11 * 60_000, rng: () => 0.1 });
    assert(afterEmpty.some((entry) => entry.zoneId === dueLater.id) && commands.length === 1, 'empty node zone blocked a later due zone');
    assert(Number(getNodeZone(NODE_GUILD, emptyZone.id).next_spawn_at) > base + 11 * 60_000, 'empty zone timer did not advance');

    let thrown = false;
    try {
      await executeNodeSpawn({ connection: { connected: false, request: async () => 'ok' }, points: [], allowedNodeTypes: [] });
    } catch {
      thrown = true;
    }
    assert(thrown, 'spawning without a connection was allowed');

    const oneOffCommands = [];
    const oneOff = await spawnNodeOneOff({
      shape: 'SINGLE',
      size: 'MEDIUM',
      anchor: { x: 1, y: 2, z: 3 },
      allowedNodeTypes: ['sulfur-ore'],
      connection: {
        connected: true,
        request: async (command) => {
          oneOffCommands.push(command);
          return 'ok';
        },
      },
    });
    assert(oneOff.zone === undefined && oneOff.spawned === 3 && oneOffCommands.length === 3, 'one-off spawn failed');
    const token = createPendingNodeOneOff({ guildId: NODE_GUILD, shape: 'DOME', size: 'SMALL', anchor: { x: 0, y: 0, z: 0 } });
    assert(typeof token === 'string' && token.length > 0, 'pending one-off token missing');
    clearNodeZones(NODE_GUILD);
  });

  await okAsync('node type multi-select saves allowed node types', async () => {
    const zone = createNodeZone({
      guildId: NODE_GUILD,
      name: 'Pick_Test',
      shape: 'RING',
      size: 'SMALL',
      anchor: { x: 1, y: 2, z: 3 },
    });
    let updatedPayload = null;
    const ctx = {
      guildId: NODE_GUILD,
      args: ['pick', zone.id],
      values: ['stone-ore', 'metal-ore'],
      async update(payload) {
        updatedPayload = payload;
        return payload;
      },
    };
    await registry.components.get('nodezone').execute(ctx);
    const saved = getNodeZone(NODE_GUILD, zone.id);
    assert(saved.allowedNodeTypes.length === 2 && saved.allowedNodeTypes.includes('metal-ore'), 'multi-select did not save types');
    assert(updatedPayload?.components?.length === 0, 'multi-select reply did not clear the menu');
    clearNodeZones(NODE_GUILD);
  });

  await okAsync('/config root and /config events reach the Node Spawners panel', async () => {
    createNodeZone({
      guildId: NODE_GUILD,
      name: 'Panel_Zone',
      shape: 'SINGLE',
      size: 'MEDIUM',
      intervalMinutes: 15,
      allowedNodeTypes: ['metal-ore'],
      anchor: { x: 5, y: 6, z: 7 },
    });
    const ctx = makeCtx();
    ctx.guildId = NODE_GUILD;
    ctx.guildConfig = getGuildSettings(NODE_GUILD);
    const root = await registry.panels.get('config').render({ ctx, params: {} });
    const rootSelect = root.components[0].components[0];
    const rootValues = rootSelect.options.map((option) => option.data?.value ?? option.value);
    assert(rootValues.includes('node-spawners'), '/config root has no Node Spawners section');
    const payload = await registry.panels.get('config').render({ ctx, params: { section: 'node-spawners', zoneId: getNodeZone(NODE_GUILD, 'Panel_Zone').id } });
    assert(payload.components.length <= 5, 'Node Spawners panel has more than 5 rows');
    const fieldsText = JSON.stringify(payload.embeds[0].toJSON());
    assert(fieldsText.includes('Panel_Zone') && fieldsText.includes('SINGLE'), 'Node Spawners panel misses the zone details');
    const eventsCtx = makeCtx();
    const eventsCommand = registry.commands.get('config');
    assert(eventsCommand, 'config command missing');
    const subEvents = eventsCommand.subcommands?.get?.('events');
    assert(Boolean(subEvents), 'config events subcommand missing');
    await subEvents.execute(eventsCtx);
    assert(
      eventsCtx.panelCalls.some((call) => call.id === 'config' && call.params?.section === 'node-spawners'),
      '/config events does not open the Node Spawners section',
    );
    clearNodeZones(NODE_GUILD);
  });

  await okAsync('raid RF linking reserves monument codes and toggles monitoring', async () => {
    const linked = linkRfAlert({ guildId: RAID_GUILD, userId: RAID_OWNER, random: () => 0.1, now: 1000 });
    assert(linked.action === 'linked' && linked.rfEnabled && linked.rfCode === 1900, 'RF link did not assign the code');
    const off = linkRfAlert({ guildId: RAID_GUILD, userId: RAID_OWNER, now: 2000 });
    assert(off.action === 'disabled' && !off.rfEnabled && off.rfCode === 1900, 'RF toggle off failed');
    const on = linkRfAlert({ guildId: RAID_GUILD, userId: RAID_OWNER, now: 3000 });
    assert(on.action === 'enabled' && on.rfEnabled && on.rfCode === 1900, 'RF toggle on failed');
    assert(RESERVED_RF_FREQUENCIES.includes(4765) && RESERVED_RF_FREQUENCIES.includes(4768), 'monument RF list is wrong');
    const code = generateRfCode(RAID_GUILD, { random: () => 3765 / 9000 });
    assert(!RESERVED_RF_FREQUENCIES.includes(code) && !(code >= 1000 && code <= 9999 && RESERVED_RF_FREQUENCIES.includes(code)), 'reserved RF code was assigned');
    assert(code >= 1000 && code <= 9999, 'RF code is not 4 digits');
    assert(parseActiveRfFrequencies('Broadcasters:\nTotal: 0\n').size === 0, 'empty broadcaster list was parsed as active');
    const liveListeners = [
      'Listeners:',
      '[55 MHz] Position: (1421.11, 8.84, 1099.44), Range: Infinity',
      '[4765 MHz] Position: (1421.11, 8.84, 1099.44), Range: Infinity',
    ].join('\n');
    const parsedListeners = parseActiveRfFrequencies(liveListeners);
    assert(parsedListeners.has(55) && parsedListeners.has(4765), 'real RF listener frequencies were not parsed');
    assert(!parsedListeners.has(1421) && !parsedListeners.has(1099) && parsedListeners.size === 2, 'RF parser read position values');
    assert(!parseActiveRfFrequencies('RF status: 4821 off').has(4821), 'inactive RF text was parsed as active');
    assert(!parseActiveRfFrequencies('RF status: 4821 inactive').has(4821), 'inactive RF text was parsed as active');
    const config = updateRaidAlertConfig(RAID_GUILD, {
      rfCooldownMinutes: 10,
      radarCooldownMinutes: 10,
      panicCooldownMinutes: 5,
      kitCooldownMinutes: 30,
      rfPollSeconds: 12,
      positionPollSeconds: 18,
    });
    const storedRaid = getGuildSettings(RAID_GUILD).raidAlerts;
    assert(getRaidAlertConfig(RAID_GUILD).rfCooldownMinutes === config.rfCooldownMinutes && config.lingerRadiusM === 40, 'raid config defaults wrong');
    assert(
      storedRaid.rfPollSeconds === 12 && storedRaid.positionPollSeconds === 18 && config.rfPollSeconds === 12 && config.positionPollSeconds === 18,
      'raid poll interval settings were not saved in guild settings',
    );
    assert(togglePanic({ guildId: RAID_GUILD, userId: RAID_OWNER, now: 4000 }).enabled === false, 'panic toggle off failed');
    assert(togglePanic({ guildId: RAID_GUILD, userId: RAID_OWNER, now: 5000 }).enabled === true, 'panic toggle on failed');
  });

  await okAsync('RF polling uses the official broadcaster command and parses listener lines', async () => {
    const commands = [];
    const connection = {
      connected: true,
      async request(command) {
        commands.push(command);
        return 'Broadcasters:\n[4821 MHz] Position: (1421.11, 8.84, 1099.44), Range: 30\nTotal: 1\n';
      },
    };
    const active = await probeActiveRfFrequencies(connection, { codes: [4821, 5555] });
    assert(commands.length === 1 && commands[0] === 'rf.listboardcaster', `RF probe command wrong: ${commands.join(', ')}`);
    assert(active.has(4821) && !active.has(5555) && active.size === 1, 'RF probe did not filter to linked codes');
    const none = await probeActiveRfFrequencies({ connected: true, request: async () => 'Broadcasters:\nTotal: 0\n' }, { codes: [4821] });
    assert(none.size === 0, 'empty RF broadcaster list returned an active code');

    // Saved poll intervals control the live loop. The first tick can run, a
    // tick before 12 s is skipped, and a tick after 12 s polls again.
    let probes = 0;
    const countedProbe = async () => {
      probes += 1;
      return new Set();
    };
    const intervalBase = 2_000_000;
    const rfManager = { connectionFor: () => connection };
    await pollRfAlerts({ rconManager: rfManager, now: intervalBase, probe: countedProbe, respectIntervals: true });
    const firstCount = probes;
    await pollRfAlerts({ rconManager: rfManager, now: intervalBase + 5_000, probe: countedProbe, respectIntervals: true });
    assert(probes === firstCount, 'RF poll ran before the saved interval elapsed');
    await pollRfAlerts({ rconManager: rfManager, now: intervalBase + 12_000, probe: countedProbe, respectIntervals: true });
    assert(probes === firstCount + 1, 'RF poll did not run after the saved interval elapsed');
  });

  await okAsync('raid alerts send distinct embeds with cooldowns', async () => {
    upsertLink({ guildId: RAID_GUILD, userId: RAID_OWNER, platform: 'xbox', gamertag: 'RaidOwnerSmoke' });
    upsertLink({ guildId: RAID_GUILD, userId: RAID_ENEMY, platform: 'xbox', gamertag: 'RaidEnemySmoke' });
    upsertLink({ guildId: RAID_GUILD, userId: RAID_TRUSTED, platform: 'xbox', gamertag: 'RaidTrustedSmoke' });
    const team = createTeam({ guildId: RAID_GUILD, name: 'Raid Smoke Team', tag: 'RST', ownerId: RAID_OWNER });
    getDb().prepare('UPDATE teams SET role_id = ?, raid_channel_id = ? WHERE id = ?').run(ROLE_ID, RAID_CHANNEL_ID, team.id);
    const sent = { dm: [], channel: [] };
    const ownerUser = {
      id: RAID_OWNER,
      async send(payload) {
        sent.dm.push(payload);
        return payload;
      },
    };
    const channel = {
      id: RAID_CHANNEL_ID,
      name: 'raid-alerts',
      async send(payload) {
        sent.channel.push(payload);
        return payload;
      },
    };
    const client = {
      users: {
        cache: new Map([[RAID_OWNER, ownerUser]]),
        async fetch(id) {
          return String(id) === RAID_OWNER ? ownerUser : null;
        },
      },
      channels: {
        cache: new Map([[RAID_CHANNEL_ID, channel]]),
        async fetch() {
          return channel;
        },
      },
    };
    const playerList = JSON.stringify([{ Name: 'RaidOwnerSmoke', id: '1', posi: '(100, 50, 200)' }]);
    const connection = {
      connected: true,
      async request(command) {
        if (command === 'playerlist') return playerList;
        return 'ok';
      },
    };
    const rconManager = { connectionFor: (guildId) => (guildId === RAID_GUILD ? connection : null) };

    const base = await setBaseRadar({ guildId: RAID_GUILD, userId: RAID_OWNER, connection, now: 10_000 });
    assert(base.profile.base.x === 100 && base.profile.base.y === 50 && base.profile.base.z === 200, 'base radar coords were not saved');

    const profile = getRaidProfile(RAID_GUILD, RAID_OWNER);
    const rfNow = 100_000;
    const rfFirst = await pollRfAlerts({
      client,
      rconManager,
      now: rfNow,
      probe: async () => new Set([profile.rfCode]),
    });
    const raidAlert = rfFirst.find((alert) => alert.guildId === RAID_GUILD && alert.kind === 'rf');
    assert(raidAlert, 'RF poll did not fire');
    assert(embedTitle(sent.dm[0].embeds[0]) === 'RF Signal', 'RF alert title wrong');
    assert(embedFields(sent.dm[0].embeds[0]).some((field) => field.name === 'Trigger' && field.value === 'RF Signal'), 'RF Trigger field missing');
    const rfDmCount = sent.dm.length;
    const rfChannelCount = sent.channel.length;
    const rfCooldown = await pollRfAlerts({
      client,
      rconManager,
      now: rfNow + 60_000,
      probe: async () => new Set([profile.rfCode]),
    });
    assert(rfCooldown.filter((alert) => alert.guildId === RAID_GUILD && alert.kind === 'rf').length === 0, 'RF cooldown did not suppress the alert');
    assert(sent.dm.length === rfDmCount && sent.channel.length === rfChannelCount, 'suppressed RF alert still sent messages');
    const rfAgain = await pollRfAlerts({
      client,
      rconManager,
      now: rfNow + 11 * 60_000,
      probe: async () => new Set([profile.rfCode]),
    });
    assert(rfAgain.some((alert) => alert.guildId === RAID_GUILD && alert.kind === 'rf'), 'RF alert did not fire after cooldown');

    const trustedIds = setTrustedPlayers({ guildId: RAID_GUILD, userId: RAID_OWNER, userIds: [`<@${RAID_TRUSTED}>`] });
    assert(trustedIds.length === 1 && listTrustedIds(RAID_GUILD, RAID_OWNER)[0] === RAID_TRUSTED, 'trust list save failed');
    assert(parseTrustedIds(`<@${RAID_TRUSTED}> 999999999999999999`).length === 2, 'trust mention parser failed');

    const snapshot = [
      { name: 'RaidOwnerSmoke', position: { x: 100, y: 50, z: 200 }, userId: RAID_OWNER },
      { name: 'RaidTrustedSmoke', position: { x: 101, y: 50, z: 200 }, userId: RAID_TRUSTED },
      { name: 'RaidEnemySmoke', position: { x: 105, y: 50, z: 202 }, userId: RAID_ENEMY },
    ];
    const radarNow = 200_000;
    const first = await pollRaidRadar({ client, snapshot: async () => snapshot, now: radarNow });
    assert(first.filter((alert) => alert.guildId === RAID_GUILD && alert.kind === 'radar').length === 0, 'radar fired on the first check');
    const dmBefore = sent.dm.length;
    const second = await pollRaidRadar({ client, snapshot: async () => snapshot, now: radarNow + 45_000 });
    assert(second.filter((alert) => alert.guildId === RAID_GUILD && alert.kind === 'radar').length === 0, 'radar fired before ~90 seconds');
    const thirdCheck = await pollRaidRadar({ client, snapshot: async () => snapshot, now: radarNow + 90_000 });
    const radarAlert = thirdCheck.find((alert) => alert.guildId === RAID_GUILD && alert.kind === 'radar');
    assert(radarAlert, 'radar did not fire after the consecutive checks (~90s)');
    assert(embedTitle(sent.dm[dmBefore].embeds[0]) === 'Perimeter Radar', 'radar alert title wrong');
    assert(
      embedDescription(sent.dm[dmBefore].embeds[0]) === 'Radar Alert: Enemy player RaidEnemySmoke is lingering outside your base!',
      'radar alert text wrong',
    );
    assert(
      sent.dm.slice(dmBefore).every((payload) => !embedDescription(payload.embeds[0]).includes('RaidTrustedSmoke')),
      'trusted player triggered the radar',
    );
    assert(
      cooldownRemaining(RAID_GUILD, RAID_OWNER, 'radar', radarNow + 90_000) > 0,
      'radar cooldown was not stored',
    );
    const fourth = await pollRaidRadar({ client, snapshot: async () => snapshot, now: radarNow + 135_000 });
    assert(fourth.filter((alert) => alert.guildId === RAID_GUILD && alert.kind === 'radar').length === 0, 'radar cooldown did not suppress');
    const failedPoll = await pollRaidRadar({ client, snapshot: async () => null, now: radarNow + 180_000 });
    assert(failedPoll.filter((alert) => alert.guildId === RAID_GUILD && alert.kind === 'radar').length === 0, 'failed radar poll fired');
    await pollRaidRadar({ client, snapshot: async () => [], now: radarNow + 3 * 600_000 });
    const streakReset = await pollRaidRadar({
      snapshot: async () => [{ name: 'RaidEnemySmoke', position: { x: 105, y: 50, z: 202 }, userId: RAID_ENEMY }],
      now: radarNow + 4 * 600_000,
    });
    assert(streakReset.filter((alert) => alert.guildId === RAID_GUILD && alert.kind === 'radar').length === 0, 'radar streak did not reset after leaving');

    // Saved position interval controls the radar loop.
    let snapshots = 0;
    const countedSnapshot = async () => {
      snapshots += 1;
      return [];
    };
    const radarBase = 5_000_000;
    await pollRaidRadar({ snapshot: countedSnapshot, now: radarBase, respectIntervals: true });
    const firstSnapshots = snapshots;
    await pollRaidRadar({ snapshot: countedSnapshot, now: radarBase + 6_000, respectIntervals: true });
    assert(snapshots === firstSnapshots, 'radar poll ran before the saved interval elapsed');
    await pollRaidRadar({ snapshot: countedSnapshot, now: radarBase + 18_000, respectIntervals: true });
    assert(snapshots === firstSnapshots + 1, 'radar poll did not run after the saved interval elapsed');

    const panicNow = 500_000;
    const panic = await handleRaidAlertChat({
      guildId: RAID_GUILD,
      gamertag: 'RaidOwnerSmoke',
      message: "[QC] I'm sorry!",
      client,
      connection,
      now: panicNow,
    });
    assert(panic?.alerted, 'panic quick chat did not fire');
    assert(panic.grid && panic.grid !== '--', 'panic grid missing');
    const lastChannel = sent.channel[sent.channel.length - 1];
    assert(lastChannel.content.includes(`<@&${ROLE_ID}>`), 'panic alert did not ping the team role');
    assert(embedTitle(lastChannel.embeds[0]) === 'Panic Button', 'panic alert title wrong');
    assert(
      embedFields(lastChannel.embeds[0]).some((field) => field.name === 'Grid' && field.value.includes(panic.grid)),
      'panic alert grid field missing',
    );
    const panicCooldown = await handleRaidAlertChat({
      guildId: RAID_GUILD,
      gamertag: 'RaidOwnerSmoke',
      message: "[QC] I'm sorry!",
      client,
      connection,
      now: panicNow + 60_000,
    });
    assert(panicCooldown?.ignored === 'cooldown', 'panic cooldown did not trigger');
    const otherPhrase = await handleRaidAlertChat({
      guildId: RAID_GUILD,
      gamertag: 'RaidOwnerSmoke',
      message: "Let's go!",
      client,
      connection,
      now: panicNow + 60_000,
    });
    assert(otherPhrase === null, 'non-panic quick chat fired the panic alert');
    assert(PANIC_PHRASES.includes("I'm sorry!"), 'panic phrase list missing default phrase');
    assert(!PANIC_PHRASES.includes('Follow me'), 'Follow me is still a panic phrase');
    const followMe = await handleRaidAlertChat({
      guildId: RAID_GUILD,
      gamertag: 'RaidOwnerSmoke',
      message: 'Follow me',
      client,
      connection,
      now: panicNow + 120_000,
    });
    assert(followMe === null, 'Follow me fired the panic alert');

    const kitCommands = [];
    const kitConnection = {
      connected: true,
      async request(command) {
        kitCommands.push(command);
        return 'ok';
      },
    };
    const kit = await claimRaidKit({ guildId: RAID_GUILD, userId: RAID_OWNER, connection: kitConnection, now: 600_000 });
    assert(kit.ok && kit.delivered === 4, 'raid kit delivery failed');
    assert(
      kitCommands.length === 4 &&
        kitCommands[0].includes('battery.small') &&
        kitCommands[1].includes('electric.seismicsensor') &&
        kitCommands[2].includes('electric.rf.broadcaster') &&
        kitCommands[3].includes('wiretool'),
      'raid kit item shortnames are wrong',
    );
    let kitBlocked = false;
    try {
      await claimRaidKit({ guildId: RAID_GUILD, userId: RAID_OWNER, connection: kitConnection, now: 600_000 + 60_000 });
    } catch {
      kitBlocked = true;
    }
    assert(kitBlocked, 'raid kit cooldown did not block');
    const kitAgain = await claimRaidKit({
      guildId: RAID_GUILD,
      userId: RAID_OWNER,
      connection: kitConnection,
      now: 600_000 + 31 * 60_000,
    });
    assert(kitAgain.ok, 'raid kit did not work after its cooldown');
  });

  await okAsync('/player-actions shows the five raid alert buttons with SVG icons', async () => {
    const ctx = makeCtx();
    ctx.guildId = RAID_GUILD;
    ctx.userId = RAID_OWNER;
    ctx.guildConfig = getGuildSettings(RAID_GUILD);
    ctx.member = { id: RAID_OWNER, roles: { cache: new Map() }, guild: { id: RAID_GUILD, ownerId: RAID_OWNER }, permissions: { has: () => false } };
    const payload = await registry.panels.get('player-actions').render({ ctx, params: {} });
    assert(payload.components.length <= 5, 'player-actions exceeded the 5 action row limit');
    const buttons = payload.components.flatMap((componentRow) => componentRow.components ?? []).map((entry) => entry.data ?? entry);
    const labels = buttons.map((button) => button.label);
    assert(
      ['Link RF Raid Alert', 'Claim 2-Wire Raid Kit', 'Set Base Radar', 'Manage Base Trust', 'Toggle Panic Button'].every((label) =>
        labels.includes(label),
      ),
      'a raid alert button label is missing',
    );
    const raidRow = payload.components.find((componentRow) =>
      (componentRow.components ?? []).some((entry) => String((entry.data ?? entry).custom_id ?? '').includes(':raid:')),
    );
    assert(raidRow?.components?.length === 5, 'the five raid alert buttons do not share one row');
    const emojis = raidRow.components.map((entry) => (entry.data ?? entry).emoji?.name ?? '');
    assert(emojis.every((name) => name.length > 0 && (name.startsWith('astro_') || /\p{Extended_Pictographic}/u.test(name))), 'raid buttons have no icons');
    assert(
      payload.components.every((componentRow) => (componentRow.components ?? []).length <= 5),
      'a player-actions row has more than 5 components',
    );
  });

  await okAsync('consolidated player and staff panels keep the right routes', async () => {
    const { HUB_ADMIN_DESTINATIONS, HUB_MOD_DESTINATIONS, HUB_PLAYER_DESTINATIONS } = await import('../src/config/panel-hub.js');
    const ctx = makeCtx();
    ctx.guildId = RAID_GUILD;
    ctx.userId = RAID_OWNER;
    ctx.guildConfig = getGuildSettings(RAID_GUILD);
    ctx.guild = { id: RAID_GUILD, name: 'Raid Smoke' };
    ctx.member = { id: RAID_OWNER, roles: { cache: new Map() }, guild: { id: RAID_GUILD, ownerId: RAID_OWNER }, permissions: { has: () => false } };

    const optionValues = (componentRow) =>
      (componentRow.components[0].options ?? []).map((option) => option.data?.value ?? option.value);
    const playerMenu = await registry.panels.get('player-panel').render({ ctx, params: {} });
    assert(playerMenu.components.length <= 5, 'player-panel menu exceeded the 5 row limit');
    const playerValues = optionValues(playerMenu.components[0]);
    assert(
      JSON.stringify(playerValues) === JSON.stringify(HUB_PLAYER_DESTINATIONS.map((entry) => entry.id)),
      'player menu destinations do not match HUB_PLAYER_DESTINATIONS',
    );
    assert(
      playerValues.includes('player-actions') && playerValues.includes('claim'),
      'player menu is missing Teleports & Raid or Daily, Kits & Rides',
    );

    const featurePanel = await registry.panels.get('feature-switches').render({ ctx, params: { backPanel: 'config' } });
    const featureIds = featurePanel.components
      .flatMap((componentRow) => componentRow.components ?? [])
      .map((entry) => String((entry.data ?? entry).custom_id ?? ''));
    assert(featureIds.some((id) => id.includes('feature-switches:refresh:config')), 'feature switch Refresh lost the config target');
    assert(featureIds.some((id) => id.includes('nav:back:config')), 'feature switch Back lost the config target');
    const refreshCalls = [];
    await registry.components.get('feature-switches').execute({
      args: ['refresh', 'config'],
      panel: (id, params) => refreshCalls.push({ id, params }),
    });
    assert(
      refreshCalls[0]?.id === 'feature-switches' && refreshCalls[0]?.params?.backPanel === 'config',
      'feature switch refresh component lost the back panel',
    );

    const kit = await registry.panels.get('kit-panel').render({ ctx, params: {} });
    const kitIds = kit.components
      .flatMap((componentRow) => componentRow.components ?? [])
      .map((entry) => String((entry.data ?? entry).custom_id ?? ''));
    assert(kitIds.some((id) => id.includes('nav:refresh:kit-panel')), 'kit panel Refresh does not reload kit-panel');
    assert(kitIds.some((id) => id.includes('nav:back:admin-hub')), 'kit panel Back does not return to admin-hub');
    assert(kitIds.some((id) => id.includes('kbuilder:open')), 'kit panel has no Visual Kit Builder button');

    assert(!registry.panels.get('mod-hub'), 'old mod-hub panel still exists');
    const staffPanel = await registry.panels.get('staff-hub').render({ params: {} });
    assert(
      JSON.stringify(optionValues(staffPanel.components[0])) === JSON.stringify(HUB_MOD_DESTINATIONS.map((entry) => entry.id)),
      'staff panel destinations do not match HUB_MOD_DESTINATIONS',
    );
    const adminPanel = await registry.panels.get('admin-hub').render({ params: {} });
    assert(
      JSON.stringify(optionValues(adminPanel.components[0])) === JSON.stringify(HUB_ADMIN_DESTINATIONS.map((entry) => entry.id)),
      'admin panel destinations do not match HUB_ADMIN_DESTINATIONS',
    );
  });
}
