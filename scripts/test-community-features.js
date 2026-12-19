import { ensureGuild, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { createTeam } from '../src/db/repositories/teams.js';
import { getDb } from '../src/db/index.js';
import { balances, credit } from '../src/services/economy-service.js';
import {
  CUSTOM_EVENT_TYPES,
  activeCustomEvent,
  finishCustomEvent,
  handleEventKill,
  joinCustomEvent,
  parseModifierList,
  recoverEventEffects,
  saveCustomEventConfig,
  startCustomEvent,
} from '../src/services/custom-event-service.js';
import {
  acceptContract,
  cancelContract,
  completeVisitContract,
  createContract,
  expireContracts,
  getContract,
  handleContractKill,
} from '../src/services/contract-service.js';
import { addWarZone, captureWarZone, getWarZone, tickWarMap } from '../src/services/war-map-service.js';
import { claimPassportMission, passportSummary, recordPassportEvent } from '../src/services/passport-service.js';
import {
  approveEventRequest,
  denyEventRequest,
  expireEventRequests,
  requestEvent,
  saveEventQueueSettings,
} from '../src/services/event-queue-service.js';
import {
  chooseAdaptiveEventType,
  getDirectorConfig,
  saveDirectorConfig,
  tickAdaptiveDirector,
} from '../src/services/adaptive-director-service.js';
import { recordDangerPoint, heatmapSummary, buildHeatmapPng } from '../src/services/danger-heatmap-service.js';
import { buildWipeRecapEmbed } from '../src/services/wipe-recap-service.js';
import { recordWipeSnapshot } from '../src/services/history-service.js';
import { resetWipeCoordinateData } from '../src/services/wipe-reset.js';
import {
  buildLiveMapPayload,
  getLiveMap,
  listChannelLiveMaps,
  liveMapCapacityIssue,
  registerLiveMap,
  refreshLiveMaps,
} from '../src/services/live-map-service.js';
import {
  formatWorldSize,
  getGuildMapInfo,
  normalizeWorldSize,
  rustGridCells,
  rustGridRef,
  saveGuildMapInfo,
} from '../src/services/map-info-service.js';
import {
  ALL_MONUMENTS,
  MAP_DESCRIPTION_PRESETS,
  MONUMENT_CATEGORIES,
  MONUMENT_IDS,
  buildBootCommands,
  buildBootCommandsFile,
  buildMapMakerPng,
  buildMapPlanView,
  createMapPlan,
  deleteMapPlan,
  getMapPlan,
  listMapPlans,
  parseMapDescription,
  updateMapPlan,
} from '../src/services/map-maker-service.js';
import communityPanel from '../src/panels/community.js';
import communityComponent from '../src/components/community.js';
import navComponent from '../src/components/navigation.js';

const GUILD = '920000000000000201';
const ALICE = '220000000000000201';
const BOB = '220000000000000202';
const CARL = '220000000000000203';
const NOW = 1_800_000_000_000;

function makeFake() {
  const commands = [];
  let modifierList = 'wood|gather = 3|collection = 3|';
  let printPos = '(100, 20, 100)';
  return {
    commands,
    setModifierList(value) {
      modifierList = value;
    },
    setPrintPos(value) {
      printPos = value;
    },
    connection: {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command === 'modifiers.listallmodifiers') return modifierList;
        if (command.startsWith('server.printpos')) return printPos;
        if (command === 'playerlist') return JSON.stringify([{ displayname: 'CommAlice' }]);
        if (command.startsWith('say ') || command.startsWith('global.say ')) return '';
        return 'Command executed';
      },
      send: async (command) => {
        commands.push(command);
      },
    },
  };
}

export async function testCommunityFeatures({ ok, okAsync, payloadLimitIssues, registry }) {
  await okAsync('live grouped modifiers parse, restore and recover after a crash', async () => {
    const live = [
      'wood|gather = 3|collection = 3|',
      'rock|tool = 3|',
      'metal.ore|gather = 3|',
      'stones|collection = 3|',
    ].join('\n');
    const parsed = parseModifierList(live);
    if (!parsed.ok || parsed.modifiers.length !== 5) {
      throw new Error(`live grouped modifier format did not parse: ${JSON.stringify(parsed)}`);
    }
    if (
      !parsed.modifiers.some((entry) => entry.item === 'wood' && entry.modifier === 'gather' && entry.scale === 3) ||
      !parsed.modifiers.some((entry) => entry.item === 'wood' && entry.modifier === 'collection' && entry.scale === 3) ||
      !parsed.modifiers.some((entry) => entry.item === 'rock' && entry.modifier === 'tool' && entry.scale === 3)
    ) {
      throw new Error('grouped modifier entries are wrong');
    }
    if (!parseModifierList('rock collection 2').ok || parseModifierList('unreadable noise').ok) {
      throw new Error('legacy modifier parser behavior changed');
    }

    const RECOVERY_GUILD = '920000000000000202';
    ensureGuild({ id: RECOVERY_GUILD, name: 'Recovery Smoke' });
    const fake = makeFake();
    fake.setModifierList(live);
    saveCustomEventConfig(RECOVERY_GUILD, 'timed_modifiers', {
      enabled: true,
      durationMinutes: 10,
      options: {
        modifierPreset: 'custom',
        customModifiers: [{ item: 'wood', modifier: 'gather', scale: 2 }],
        quickChatJoin: 'Recovery Mod Join',
        quickChatLeave: 'Recovery Mod Leave',
      },
    });
    await startCustomEvent({
      guildId: RECOVERY_GUILD,
      type: 'timed_modifiers',
      actorId: ALICE,
      connection: fake.connection,
      now: NOW,
    });
    const modEvent = activeCustomEvent(RECOVERY_GUILD, 'timed_modifiers');
    // Simulate a crash after the event ended before cleanup could run.
    getDb().prepare("UPDATE custom_events SET status = 'ended', ended_at = ? WHERE id = ?").run(NOW + 1, modEvent.id);
    const refusing = {
      connected: true,
      request: async (command) => (command === 'modifiers.clearmodifiers' ? 'Command refused' : 'Command executed'),
    };
    await recoverEventEffects({ rconManager: { connectionFor: () => refusing } });
    const refusedState = JSON.parse(getDb().prepare('SELECT state_json FROM custom_events WHERE id = ?').get(modEvent.id).state_json);
    if (refusedState.modifierApplied !== true) throw new Error('refused modifier restore was marked complete');
    fake.commands.length = 0;
    const recovered = await recoverEventEffects({ rconManager: { connectionFor: () => fake.connection } });
    if (recovered < 1 || !fake.commands.includes('modifiers.clearmodifiers')) {
      throw new Error(`modifier recovery did not restore: ${JSON.stringify(fake.commands)}`);
    }
    if (
      !fake.commands.includes('modifiers.setmodifier "wood" gather "3"') ||
      !fake.commands.includes('modifiers.setmodifier "wood" collection "3"') ||
      !fake.commands.includes('modifiers.setmodifier "rock" tool "3"')
    ) {
      throw new Error(`modifier recovery snapshot was incomplete: ${JSON.stringify(fake.commands)}`);
    }
    const afterMod = getDb().prepare('SELECT state_json FROM custom_events WHERE id = ?').get(modEvent.id);
    if (JSON.parse(afterMod.state_json).modifierApplied !== false) throw new Error('modifier recovery flag was not cleared');

    saveCustomEventConfig(RECOVERY_GUILD, 'shrinking_ring', {
      enabled: true,
      durationMinutes: 15,
      radius: 25,
      center: { x: 10, y: 20, z: 30 },
      options: { quickChatJoin: 'Recovery Ring Join', quickChatLeave: 'Recovery Ring Leave' },
    });
    await startCustomEvent({
      guildId: RECOVERY_GUILD,
      type: 'shrinking_ring',
      actorId: ALICE,
      connection: fake.connection,
      now: NOW + 10,
    });
    const ringEvent = activeCustomEvent(RECOVERY_GUILD, 'shrinking_ring');
    const zoneName = ringEvent.state.zoneName;
    getDb().prepare("UPDATE custom_events SET status = 'cancelled', ended_at = ? WHERE id = ?").run(NOW + 20, ringEvent.id);
    fake.commands.length = 0;
    await recoverEventEffects({ rconManager: { connectionFor: () => fake.connection } });
    if (!fake.commands.some((command) => command.startsWith(`zones.deletecustomzone "${zoneName}"`))) {
      throw new Error(`zone recovery did not delete the crashed event zone: ${JSON.stringify(fake.commands)}`);
    }
  });

  await okAsync('contract board escrow, bounty kill, visit claim, cancel and expiry refunds work', async () => {
    ensureGuild({ id: GUILD, name: 'Community Smoke' });
    upsertLink({ guildId: GUILD, userId: ALICE, platform: 'xbox', gamertag: 'CommAlice' });
    upsertLink({ guildId: GUILD, userId: BOB, platform: 'xbox', gamertag: 'CommBob' });
    upsertLink({ guildId: GUILD, userId: CARL, platform: 'xbox', gamertag: 'CommTarget' });
    for (const user of [ALICE, BOB, CARL]) {
      credit({ guildId: GUILD, userId: user, amount: 5000, kind: 'daily_streak', respectCap: false });
    }

    const beforeAlice = balances(GUILD, ALICE).wallet;
    const bounty = createContract({
      guildId: GUILD,
      creatorId: ALICE,
      kind: 'bounty',
      title: 'Target practice',
      targetName: 'CommTarget',
      reward: 400,
      ttlMinutes: 60,
      now: NOW,
    });
    if (!bounty || bounty.target_user_id !== CARL || balances(GUILD, ALICE).wallet !== beforeAlice - 400) {
      throw new Error(`bounty escrow failed: ${JSON.stringify(bounty)}`);
    }
    acceptContract({ guildId: GUILD, contractId: bounty.id, userId: BOB, now: NOW + 1000 });
    const paidBefore = balances(GUILD, BOB).wallet;
    const completed = handleContractKill({
      guildId: GUILD,
      killerId: BOB,
      killerGamertag: 'CommBob',
      victimId: CARL,
      victimGamertag: 'CommTarget',
      now: NOW + 2000,
    });
    if (completed.length !== 1 || getContract(GUILD, bounty.id).status !== 'completed' || balances(GUILD, BOB).wallet !== paidBefore + 400) {
      throw new Error(`bounty kill payout failed: ${JSON.stringify(completed)}`);
    }

    const visit = createContract({
      guildId: GUILD,
      creatorId: BOB,
      kind: 'visit',
      title: 'Check the base',
      reward: 250,
      x: 100,
      y: 20,
      z: 100,
      radius: 12,
      ttlMinutes: 60,
      now: NOW,
    });
    acceptContract({ guildId: GUILD, contractId: visit.id, userId: ALICE, now: NOW + 3000 });
    const visitPaid = balances(GUILD, ALICE).wallet;
    completeVisitContract({ guildId: GUILD, contractId: visit.id, userId: ALICE, distance: 4, now: NOW + 4000 });
    if (balances(GUILD, ALICE).wallet !== visitPaid + 250) throw new Error('visit contract did not pay');

    const cancel = createContract({
      guildId: GUILD,
      creatorId: ALICE,
      kind: 'visit',
      title: 'Cancel me',
      reward: 100,
      x: 0,
      y: 0,
      z: 0,
      ttlMinutes: 60,
      now: NOW,
    });
    const cancelBefore = balances(GUILD, ALICE).wallet;
    cancelContract({ guildId: GUILD, contractId: cancel.id, actorId: ALICE, now: NOW + 5000 });
    if (balances(GUILD, ALICE).wallet !== cancelBefore + 100) throw new Error('cancelled contract did not refund');

    const expiring = createContract({
      guildId: GUILD,
      creatorId: ALICE,
      kind: 'visit',
      title: 'Expire me',
      reward: 75,
      x: 0,
      y: 0,
      z: 0,
      ttlMinutes: 10,
      now: NOW,
    });
    const expireBefore = balances(GUILD, ALICE).wallet;
    if (expireContracts({ now: NOW + 11 * 60_000 }) < 1 || balances(GUILD, ALICE).wallet !== expireBefore + 75) {
      throw new Error('expired contract did not refund');
    }
    if (getContract(GUILD, expiring.id).status !== 'expired') throw new Error('expired contract status is wrong');

    // Unlinked bounties match by victim gamertag from the kill log.
    const ghostBefore = balances(GUILD, BOB).wallet;
    const ghost = createContract({
      guildId: GUILD,
      creatorId: ALICE,
      kind: 'bounty',
      title: 'Ghost hunt',
      targetName: 'GhostPlayer',
      reward: 120,
      ttlMinutes: 60,
      now: NOW,
    });
    acceptContract({ guildId: GUILD, contractId: ghost.id, userId: BOB, now: NOW + 6000 });
    const ghostDone = handleContractKill({
      guildId: GUILD,
      killerId: BOB,
      killerGamertag: 'CommBob',
      victimId: null,
      victimGamertag: 'GhostPlayer',
      now: NOW + 7000,
    });
    if (ghostDone.length !== 1 || balances(GUILD, BOB).wallet !== ghostBefore + 120) {
      throw new Error('unlinked target bounty did not complete');
    }

    // Failed reward credit must roll back completion and escrow state.
    patchGuildSetting(GUILD, 'economy.minted', true);
    patchGuildSetting(GUILD, 'economy.mintSources.events', false);
    const mintBounty = createContract({
      guildId: GUILD,
      creatorId: ALICE,
      kind: 'bounty',
      title: 'Mint blocked',
      targetName: 'CommTarget',
      reward: 90,
      ttlMinutes: 60,
      now: NOW,
    });
    acceptContract({ guildId: GUILD, contractId: mintBounty.id, userId: BOB, now: NOW + 8000 });
    let mintFailed = false;
    try {
      handleContractKill({
        guildId: GUILD,
        killerId: BOB,
        killerGamertag: 'CommBob',
        victimId: CARL,
        victimGamertag: 'CommTarget',
        now: NOW + 9000,
      });
    } catch {
      mintFailed = true;
    }
    if (!mintFailed || getContract(GUILD, mintBounty.id).status !== 'accepted') {
      throw new Error('contract completion was not rolled back when credit failed');
    }
    recordPassportEvent({ guildId: GUILD, userId: BOB, mission: 'event_join', amount: 3, now: NOW });
    let passportFailed = false;
    try {
      claimPassportMission({ guildId: GUILD, userId: BOB, mission: 'event_join', now: NOW });
    } catch {
      passportFailed = true;
    }
    const bobJoin = passportSummary({ guildId: GUILD, userId: BOB, now: NOW }).missions.find((entry) => entry.key === 'event_join');
    if (!passportFailed || !bobJoin?.claimable || bobJoin.claimedAt) {
      throw new Error('passport claim was not rolled back when credit failed');
    }
    patchGuildSetting(GUILD, 'economy.minted', false);
    const paidAfterFix = balances(GUILD, BOB).wallet;
    const retried = handleContractKill({
      guildId: GUILD,
      killerId: BOB,
      killerGamertag: 'CommBob',
      victimId: CARL,
      victimGamertag: 'CommTarget',
      now: NOW + 10_000,
    });
    if (retried.length !== 1 || balances(GUILD, BOB).wallet !== paidAfterFix + 90) {
      throw new Error('contract retry after mint source fix did not pay');
    }
    claimPassportMission({ guildId: GUILD, userId: BOB, mission: 'event_join', now: NOW });
  });

  await okAsync('contract and war-map tables exist', () => {
    const admin = '220000000000000204';
    credit({ guildId: GUILD, userId: admin, amount: 1000, kind: 'daily_streak', respectCap: false });
    upsertLink({ guildId: GUILD, userId: admin, platform: 'xbox', gamertag: 'CommAdmin' });
    const team = createTeam({ guildId: GUILD, name: 'War Smoke', tag: 'WSM', ownerId: admin });
    const zone = addWarZone({
      guildId: GUILD,
      name: 'North Yard',
      x: 500,
      y: 20,
      z: 500,
      radius: 40,
      createdBy: admin,
      now: NOW,
    });
    let farFailed = false;
    try {
      captureWarZone({ guildId: GUILD, zoneId: zone.id, userId: admin, position: { x: 0, y: 20, z: 0 }, now: NOW + 500 });
    } catch {
      farFailed = true;
    }
    if (!farFailed) throw new Error('war map accepted a capture from outside the zone');
    const captured = captureWarZone({ guildId: GUILD, zoneId: zone.id, userId: admin, position: { x: 500, y: 20, z: 500 }, now: NOW + 1000 });
    const resetZone = addWarZone({
      guildId: GUILD,
      name: 'South Yard',
      x: -500,
      y: 20,
      z: -500,
      radius: 40,
      createdBy: admin,
      now: NOW,
    });
    captureWarZone({ guildId: GUILD, zoneId: resetZone.id, userId: admin, position: { x: -500, y: 20, z: -500 }, now: NOW + 1000 });
    const before = balances(GUILD, admin).wallet;
    tickWarMap({ now: NOW + 11 * 60_000 });
    const held = getWarZone(GUILD, zone.id);
    if (captured.team.id !== team.id || held.owner_team_id !== team.id || held.points < 10) {
      throw new Error(`war map capture/hold failed: ${JSON.stringify(held)}`);
    }
    if (balances(GUILD, admin).wallet <= before) throw new Error('war map hold tax was not paid');
    const rival = '220000000000000205';
    createTeam({ guildId: GUILD, name: 'War Rivals', tag: 'WRV', ownerId: rival });
    const taken = captureWarZone({ guildId: GUILD, zoneId: resetZone.id, userId: rival, position: { x: -500, y: 20, z: -500 }, now: NOW + 12 * 60_000 });
    if (taken.owner_team_id !== taken.team.id || taken.points !== 0) {
      throw new Error(`war map capture kept the old team's points: ${JSON.stringify(taken)}`);
    }
  });

  await okAsync('event passport records progress and claims each reward once', () => {
    for (let index = 0; index < 3; index += 1) recordPassportEvent({ guildId: GUILD, userId: ALICE, mission: 'event_join', now: NOW });
    const summary = passportSummary({ guildId: GUILD, userId: ALICE, now: NOW });
    const join = summary.missions.find((mission) => mission.key === 'event_join');
    if (!join?.claimable || join.progress !== 3) throw new Error(`passport join mission progress is wrong: ${JSON.stringify(join)}`);
    const before = balances(GUILD, ALICE).wallet;
    const claimed = claimPassportMission({ guildId: GUILD, userId: ALICE, mission: 'event_join', now: NOW });
    if (claimed.reward !== 150 || balances(GUILD, ALICE).wallet !== before + 150) throw new Error('passport reward was not paid');
    let secondFailed = false;
    try {
      claimPassportMission({ guildId: GUILD, userId: ALICE, mission: 'event_join', now: NOW });
    } catch {
      secondFailed = true;
    }
    if (!secondFailed) throw new Error('passport allowed a double claim');
  });

  await okAsync('player event queue escrows, approves, denies and expires with refunds', async () => {
    const QUEUE_GUILD = '920000000000000203';
    ensureGuild({ id: QUEUE_GUILD, name: 'Queue Smoke' });
    credit({ guildId: QUEUE_GUILD, userId: ALICE, amount: 5000, kind: 'daily_streak', respectCap: false });
    credit({ guildId: QUEUE_GUILD, userId: BOB, amount: 5000, kind: 'daily_streak', respectCap: false });
    saveEventQueueSettings(QUEUE_GUILD, { enabled: true, cost: 100, cooldownMinutes: 5, ttlMinutes: 30 }, NOW);
    saveCustomEventConfig(QUEUE_GUILD, 'node_pyramid', {
      enabled: true,
      prize: 50,
      durationMinutes: 10,
      center: { x: 50, y: 20, z: 50 },
      options: { quickChatJoin: 'Queue Node Join', quickChatLeave: 'Queue Node Leave' },
    });
    const fake = makeFake();
    const before = balances(QUEUE_GUILD, ALICE).wallet;
    const request = requestEvent({
      guildId: QUEUE_GUILD,
      requesterId: ALICE,
      eventType: 'node_pyramid',
      note: 'for testing',
      now: NOW,
    });
    if (!request?.id || balances(QUEUE_GUILD, ALICE).wallet !== before - 100) throw new Error('event request did not escrow coins');
    let cooldownBlocked = false;
    try {
      requestEvent({ guildId: QUEUE_GUILD, requesterId: ALICE, eventType: 'node_pyramid', now: NOW + 1000 });
    } catch {
      cooldownBlocked = true;
    }
    if (!cooldownBlocked) throw new Error('event request cooldown did not block spam');
    const approved = await approveEventRequest({
      guildId: QUEUE_GUILD,
      requestId: request.id,
      actorId: BOB,
      connection: fake.connection,
      now: NOW + 2000,
    });
    if (approved.request.status !== 'approved' || activeCustomEvent(QUEUE_GUILD)?.event_type !== 'node_pyramid') {
      throw new Error(`event request approval did not start the event: ${JSON.stringify(approved.request)}`);
    }
    await finishCustomEvent({ guildId: QUEUE_GUILD, type: 'node_pyramid', actorId: BOB, connection: fake.connection, now: NOW + 3000 });

    // Deny refunds.
    saveEventQueueSettings(QUEUE_GUILD, { cooldownMinutes: 1 }, NOW + 4000);
    const deniedReq = requestEvent({ guildId: QUEUE_GUILD, requesterId: BOB, eventType: 'node_pyramid', now: NOW + 4000 });
    const denyBefore = balances(QUEUE_GUILD, BOB).wallet;
    const denied = denyEventRequest({ guildId: QUEUE_GUILD, requestId: deniedReq.id, actorId: ALICE, now: NOW + 5000 });
    if (denied.request.status !== 'denied' || denied.refunded !== 100 || balances(QUEUE_GUILD, BOB).wallet !== denyBefore + 100) {
      throw new Error('denied event request did not refund');
    }
    // Expiry refunds.
    const expReq = requestEvent({ guildId: QUEUE_GUILD, requesterId: ALICE, eventType: 'node_pyramid', now: NOW + 130_000 });
    const expBefore = balances(QUEUE_GUILD, ALICE).wallet;
    if (expireEventRequests({ now: NOW + 130_000 + 31 * 60_000 }) < 1 || balances(QUEUE_GUILD, ALICE).wallet !== expBefore + 100) {
      throw new Error('expired event request did not refund');
    }
    if (getDb().prepare('SELECT status FROM event_requests WHERE id = ?').get(expReq.id)?.status !== 'expired') {
      throw new Error('expired event request status is wrong');
    }
  });

  await okAsync('adaptive director chooses by activity and starts a ready event', async () => {
    if (chooseAdaptiveEventType({ candidates: ['treasure_hunt', 'gun_game'], onlineCount: 1, recentKills: 0, recentRaidDamage: 0 }).type !== 'treasure_hunt') {
      throw new Error('director did not favor a low-population event');
    }
    if (chooseAdaptiveEventType({ candidates: ['treasure_hunt', 'hot_zone', 'boss_madness'], onlineCount: 10, recentKills: 8, recentRaidDamage: 4 }).type === 'treasure_hunt') {
      throw new Error('director did not favor a combat event during high activity');
    }
    const DIRECTOR_GUILD = '920000000000000204';
    ensureGuild({ id: DIRECTOR_GUILD, name: 'Director Smoke' });
    saveCustomEventConfig(DIRECTOR_GUILD, 'timed_modifiers', {
      enabled: true,
      durationMinutes: 10,
      options: {
        modifierPreset: 'custom',
        customModifiers: [{ item: 'wood', modifier: 'gather', scale: 2 }],
        quickChatJoin: 'Director Mod Join',
        quickChatLeave: 'Director Mod Leave',
      },
    });
    saveDirectorConfig(DIRECTOR_GUILD, { enabled: true, cooldownMinutes: 5, minPlayers: 1 }, NOW);
    const fake = makeFake();
    const result = await tickAdaptiveDirector({
      rconManager: { connectionFor: () => fake.connection },
      now: NOW + 1000,
      onlineCount: 2,
    });
    const started = result.started.find((entry) => entry.guildId === DIRECTOR_GUILD);
    if (!started || activeCustomEvent(DIRECTOR_GUILD)?.event_type !== 'timed_modifiers') {
      throw new Error(`director did not start the ready event: ${JSON.stringify(result)}`);
    }
    if (getDirectorConfig(DIRECTOR_GUILD).lastEventType !== 'timed_modifiers') throw new Error('director did not save last event');
    await finishCustomEvent({
      guildId: DIRECTOR_GUILD,
      type: 'timed_modifiers',
      actorId: ALICE,
      connection: fake.connection,
      now: NOW + 2000,
    });
  });

  await okAsync('shrinking ring tracks kills and falls back to top kills for the winner', async () => {
    const RING_GUILD = '920000000000000205';
    ensureGuild({ id: RING_GUILD, name: 'Ring Smoke' });
    upsertLink({ guildId: RING_GUILD, userId: ALICE, platform: 'xbox', gamertag: 'RingAlice' });
    upsertLink({ guildId: RING_GUILD, userId: BOB, platform: 'xbox', gamertag: 'RingBob' });
    upsertLink({ guildId: RING_GUILD, userId: CARL, platform: 'xbox', gamertag: 'RingCarl' });
    saveCustomEventConfig(RING_GUILD, 'shrinking_ring', {
      enabled: true,
      durationMinutes: 15,
      radius: 40,
      center: { x: 200, y: 20, z: 200 },
      options: { minRadius: 5, shrinkStep: 5, shrinkIntervalMinutes: 2, quickChatJoin: 'Ring Fallback Join', quickChatLeave: 'Ring Fallback Leave' },
    });
    for (const user of [ALICE, BOB, CARL]) joinCustomEvent({ guildId: RING_GUILD, type: 'shrinking_ring', userId: user });
    const fake = makeFake();
    await startCustomEvent({ guildId: RING_GUILD, type: 'shrinking_ring', actorId: ALICE, connection: fake.connection, now: NOW });
    const kill = await handleEventKill({
      guildId: RING_GUILD,
      event: { npc: false, weapon: 'AK-47', coordinates: { x: 200, y: 20, z: 200 } },
      killer: { userId: ALICE, gamertag: 'RingAlice' },
      victim: { userId: BOB, gamertag: 'RingBob' },
      connection: fake.connection,
      now: NOW + 1000,
    });
    if (kill?.action !== 'ring_kill' || activeCustomEvent(RING_GUILD, 'shrinking_ring')?.participants.find((entry) => entry.user_id === ALICE)?.kills !== 1) {
      throw new Error(`ring kill was not tracked: ${JSON.stringify(kill)}`);
    }
    const finished = await finishCustomEvent({
      guildId: RING_GUILD,
      type: 'shrinking_ring',
      actorId: ALICE,
      connection: fake.connection,
      now: NOW + 2000,
    });
    if (finished.winner_id !== ALICE) throw new Error(`ring kill fallback picked the wrong winner: ${finished.winner_id}`);
    if (!CUSTOM_EVENT_TYPES.includes('shrinking_ring')) throw new Error('event catalogue is missing shrinking ring');
  });

  await okAsync('wipe reset clears war zones, danger points and refunds visit contracts', async () => {
    const RESET_GUILD = '920000000000000206';
    ensureGuild({ id: RESET_GUILD, name: 'Reset Smoke' });
    credit({ guildId: RESET_GUILD, userId: ALICE, amount: 1000, kind: 'daily_streak', respectCap: false });
    upsertLink({ guildId: RESET_GUILD, userId: ALICE, platform: 'xbox', gamertag: 'ResetAlice' });
    addWarZone({ guildId: RESET_GUILD, name: 'Reset Zone', x: 10, y: 20, z: 10, radius: 20, createdBy: ALICE, now: NOW });
    recordDangerPoint({ guildId: RESET_GUILD, kind: 'pvp_kill', x: 10, y: 20, z: 10, now: NOW });
    const before = balances(RESET_GUILD, ALICE).wallet;
    const visit = createContract({
      guildId: RESET_GUILD,
      creatorId: ALICE,
      kind: 'visit',
      title: 'Old map visit',
      reward: 50,
      x: 10,
      y: 20,
      z: 10,
      radius: 10,
      ttlMinutes: 60,
      now: NOW,
    });
    const reset = await resetWipeCoordinateData({ guildId: RESET_GUILD });
    if (reset.errors.length > 0) throw new Error(`wipe reset errors: ${reset.errors.join(', ')}`);
    const zonesLeft = getDb().prepare('SELECT COUNT(*) AS c FROM war_map_zones WHERE guild_id = ?').get(RESET_GUILD).c;
    const pointsLeft = getDb().prepare('SELECT COUNT(*) AS c FROM danger_points WHERE guild_id = ?').get(RESET_GUILD).c;
    if (Number(zonesLeft) !== 0 || Number(pointsLeft) !== 0) throw new Error('wipe reset left map state behind');
    if (getContract(RESET_GUILD, visit.id).status !== 'cancelled' || balances(RESET_GUILD, ALICE).wallet !== before) {
      throw new Error('wipe reset did not refund the visit contract');
    }
  });

  await okAsync('danger heatmap, recap and community panel render all sections', async () => {
    ensureGuild({ id: GUILD, name: 'Community Smoke' });
    if (
      normalizeWorldSize('bad') !== 4000 ||
      formatWorldSize(3500) !== '3.5k' ||
      formatWorldSize(4500) !== '4.5k' ||
      rustGridCells(3500) !== 23 ||
      rustGridRef(-1750, 1750, 3500) !== 'A0' ||
      rustGridRef(1749, -1749, 3500) !== 'W22' ||
      rustGridRef(1999, -1999, 4000) !== 'Z25' ||
      rustGridRef(2249, -2249, 4500) !== 'AD29'
    ) {
      throw new Error('Rust world size or grid helper is wrong');
    }
    saveGuildMapInfo({ guildId: GUILD, worldSize: 3500, seed: '1263339660', now: NOW });
    if (getGuildMapInfo(GUILD).worldSize !== 3500 || getGuildMapInfo(GUILD).seed !== '1263339660') {
      throw new Error('saved map info did not load');
    }
    recordDangerPoint({ guildId: GUILD, kind: 'pvp_kill', x: 120, y: 20, z: 120, now: NOW });
    recordDangerPoint({ guildId: GUILD, kind: 'pvp_kill', x: 140, y: 20, z: 140, now: NOW });
    recordDangerPoint({ guildId: GUILD, kind: 'pvp_kill', x: 420, y: 20, z: 420, now: NOW });
    recordDangerPoint({ guildId: GUILD, kind: 'event', x: 900, y: 20, z: 900, now: NOW });
    const summary = heatmapSummary(GUILD, { now: NOW + 1000 });
    if (summary.total < 4 || !summary.hotspots[0]?.grid || !summary.suggestion) {
      throw new Error(`heatmap summary is wrong: ${JSON.stringify(summary)}`);
    }
    const map = buildHeatmapPng(GUILD, { now: NOW + 1000 });
    const png = Buffer.from(map.png);
    if (png.length < 100 || png[0] !== 0x89 || png[1] !== 0x50) throw new Error('heatmap PNG output is invalid');
    if (map.map.worldSize !== 3500 || map.map.gridMax !== 'W22' || map.map.worldSizeLabel !== '3.5k') {
      throw new Error(`heatmap did not use the server world size: ${JSON.stringify(map.map)}`);
    }
    if (summary.hotspots[0].grid !== rustGridRef(summary.hotspots[0].x, summary.hotspots[0].z, 3500)) {
      throw new Error('heatmap hotspot grid does not use the server world size');
    }
    if (map.live.redCells < 1 || map.live.yellowCells < 1) {
      throw new Error(`heatmap red/yellow overlay levels are wrong: ${JSON.stringify(map.live)}`);
    }
    const clanZone = map.zones.find((zone) => zone.owner_tag === 'WSM');
    if (!clanZone || map.live.claimedZones < 1) throw new Error('heatmap is missing the claimed clan area and tag');

    const edits = [];
    const liveMessage = { id: 'live-map-1', edit: async (payload) => edits.push(payload) };
    const liveClient = { channels: { fetch: async () => ({ messages: { fetch: async () => liveMessage } }) } };
    registerLiveMap({ guildId: GUILD, channelId: 'chan-1', messageId: 'live-map-1', mode: 'heatmap', createdBy: ALICE, now: NOW });
    const livePayload = buildLiveMapPayload(GUILD, { mode: 'heatmap', now: NOW + 1000 });
    if (!livePayload.files?.[0] || !JSON.stringify(livePayload.embeds).includes('[WSM]')) {
      throw new Error('live map payload is missing the map image or clan tag');
    }
    if (!JSON.stringify(livePayload.embeds).includes('3.5k') || !JSON.stringify(livePayload.embeds).includes('A0–W22')) {
      throw new Error('live map payload is missing the Rust world size grid');
    }
    const refreshed = await refreshLiveMaps({ client: liveClient, now: NOW + 2000 });
    if (refreshed.updated !== 1 || edits.length !== 1 || !edits[0].files?.[0] || !Array.isArray(edits[0].attachments)) {
      throw new Error(`live map watcher did not edit the message: ${JSON.stringify(refreshed)}`);
    }
    if (!getLiveMap('live-map-1')) throw new Error('live map registration was lost');
    let moveBlocked = false;
    try {
      registerLiveMap({ guildId: GUILD, channelId: 'chan-other', messageId: 'live-map-1', now: NOW });
    } catch (error) {
      moveBlocked = /another channel/i.test(error.message);
    }
    if (!moveBlocked || getLiveMap('live-map-1')?.channel_id !== 'chan-1' || listChannelLiveMaps('chan-other').length !== 0) {
      throw new Error('live map registration allowed moving a message to another channel');
    }

    const capGuild = '920000000000000299';
    registerLiveMap({ guildId: capGuild, channelId: 'cap-1', messageId: 'cap-msg-1', mode: 'heatmap', now: NOW });
    let channelCapBlocked = false;
    try {
      registerLiveMap({ guildId: capGuild, channelId: 'cap-1', messageId: 'cap-msg-1b', now: NOW });
    } catch {
      channelCapBlocked = true;
    }
    if (!channelCapBlocked || !liveMapCapacityIssue({ guildId: capGuild, channelId: 'cap-1' })) {
      throw new Error('live map channel cap did not block a second map');
    }
    registerLiveMap({ guildId: capGuild, channelId: 'cap-1', messageId: 'cap-msg-1', mode: 'warmap', now: NOW });
    registerLiveMap({ guildId: capGuild, channelId: 'cap-2', messageId: 'cap-msg-2', now: NOW + 1 });
    registerLiveMap({ guildId: capGuild, channelId: 'cap-3', messageId: 'cap-msg-3', now: NOW + 2 });
    let guildCapBlocked = false;
    try {
      registerLiveMap({ guildId: capGuild, channelId: 'cap-4', messageId: 'cap-msg-4', now: NOW + 3 });
    } catch {
      guildCapBlocked = true;
    }
    if (!guildCapBlocked || !liveMapCapacityIssue({ guildId: capGuild, channelId: 'cap-4' })) {
      throw new Error('live map guild cap did not block a fourth map');
    }
    const renderEdits = [];
    const renderMessages = new Map(
      ['cap-msg-1', 'cap-msg-2', 'cap-msg-3'].map((id) => [
        id,
        { id, edit: async (payload) => renderEdits.push(payload) },
      ]),
    );
    const renderClient = {
      channels: {
        fetch: async () => ({ messages: { fetch: async (messageId) => renderMessages.get(messageId) ?? null } }),
      },
    };
    const capMap = buildHeatmapPng(capGuild, { now: NOW + 2000, size: 768 });
    let renderCalls = 0;
    const capRefreshed = await refreshLiveMaps({
      client: renderClient,
      now: NOW + 2000,
      renderMap: (guildId) => {
        if (guildId !== capGuild) throw new Error(`unexpected render for ${guildId}`);
        renderCalls += 1;
        return capMap;
      },
    });
    if (capRefreshed.updated !== 3 || renderEdits.length !== 3 || renderCalls !== 1) {
      throw new Error(`live map refresh should render once per guild: calls=${renderCalls} ${JSON.stringify(capRefreshed)}`);
    }
    if (renderEdits.some((payload) => !payload.files?.[0])) {
      throw new Error('live map refresh is missing the shared map image');
    }

    recordWipeSnapshot({
      guildId: GUILD,
      label: 'Smoke Wipe',
      wipedAt: NOW,
      topPlayers: [{ userId: ALICE, score: 1234 }],
      topClan: { name: 'War Smoke', tag: 'WSM' },
      topScore: 1234,
      totalKills: 12,
    });
    const recap = buildWipeRecapEmbed(GUILD, { now: NOW + 1000 });
    const recapText = JSON.stringify(recap.toJSON ? recap.toJSON() : recap);
    if (!recapText.includes('Wipe Story Recap') || !recapText.includes('Smoke Wipe')) {
      throw new Error('wipe recap embed is missing saved wipe data');
    }

    if (!registry.commands.get('community')) throw new Error('/community command is not registered');
    const ctx = {
      guildId: GUILD,
      userId: ALICE,
      grants: new Set(['admin']),
      guildConfig: { channels: {} },
    };
    for (const section of ['contracts', 'warmap', 'passport', 'queue', 'director', 'recap', 'heatmap', 'mapmaker']) {
      const view = await communityPanel.render({ ctx, params: { section } });
      const issues = payloadLimitIssues(view);
      if (issues.length > 0) throw new Error(`${section} panel payload issue: ${issues.join(', ')}`);
      if (!view.embeds?.[0]) throw new Error(`${section} panel has no embed`);
      if (['warmap', 'heatmap'].includes(section) && !view.files?.length) {
        throw new Error(`${section} panel has no live map image`);
      }
    }

    let posted = null;
    await communityComponent.execute({
      ...ctx,
      args: ['postlive', 'warmap'],
      deferUpdate: async () => null,
      channel: {
        id: 'chan-live',
        send: async (payload) => {
          posted = payload;
          return { id: 'live-posted-1', channelId: 'chan-live' };
        },
      },
      panel: (id, params) => ({ id, params }),
    });
    if (!posted?.files?.[0] || !getLiveMap('live-posted-1')) throw new Error('Post Live Map did not post or register the map');

    let reuseSent = 0;
    let reuseEdited = 0;
    let reuseDeleted = 0;
    let reuseResult = null;
    const oldLive = {
      id: 'live-posted-1',
      channelId: 'chan-live',
      edit: async () => {
        reuseEdited += 1;
      },
      delete: async () => {
        reuseDeleted += 1;
      },
    };
    await communityComponent.execute({
      ...ctx,
      args: ['postlive', 'heatmap'],
      deferUpdate: async () => null,
      channel: {
        id: 'chan-live',
        send: async () => {
          reuseSent += 1;
          return { id: 'live-reused-send', channelId: 'chan-live' };
        },
        messages: { fetch: async (messageId) => (messageId === 'live-posted-1' ? oldLive : null) },
      },
      panel: (id, params) => {
        reuseResult = { id, params };
        return reuseResult;
      },
    });
    if (
      reuseSent !== 0 ||
      reuseEdited !== 1 ||
      reuseDeleted !== 0 ||
      listChannelLiveMaps('chan-live').length !== 1 ||
      getLiveMap('live-posted-1')?.mode !== 'heatmap' ||
      !reuseResult?.params?.notice?.includes('updated')
    ) {
      throw new Error('extra Post Live Map press did not reuse the existing map');
    }

    let replaceSent = 0;
    let replaceDeleted = 0;
    const failedOldLive = {
      id: 'live-posted-1',
      channelId: 'chan-live',
      edit: async () => {
        throw Object.assign(new Error('message is gone'), { code: 10008 });
      },
      delete: async () => {
        replaceDeleted += 1;
      },
    };
    await communityComponent.execute({
      ...ctx,
      args: ['postlive', 'warmap'],
      deferUpdate: async () => null,
      channel: {
        id: 'chan-live',
        send: async () => {
          replaceSent += 1;
          return { id: 'live-posted-2', channelId: 'chan-live' };
        },
        messages: { fetch: async () => failedOldLive },
      },
      panel: (id, params) => ({ id, params }),
    });
    if (
      replaceSent !== 1 ||
      replaceDeleted !== 1 ||
      listChannelLiveMaps('chan-live').length !== 1 ||
      getLiveMap('live-posted-1') ||
      !getLiveMap('live-posted-2')
    ) {
      throw new Error('Post Live Map did not replace a live map when reuse failed');
    }
    let transientSends = 0;
    let transientError = null;
    const transientOld = {
      id: 'live-posted-2',
      channelId: 'chan-live',
      edit: async () => {
        throw Object.assign(new Error('Discord service unavailable'), { code: 0 });
      },
      delete: async () => {
        throw new Error('transient failure must not delete the old message');
      },
    };
    try {
      await communityComponent.execute({
        ...ctx,
        args: ['postlive', 'heatmap'],
        deferUpdate: async () => null,
        channel: {
          id: 'chan-live',
          send: async () => {
            transientSends += 1;
            return { id: 'live-posted-3', channelId: 'chan-live' };
          },
          messages: { fetch: async () => transientOld },
        },
        panel: (id, params) => ({ id, params }),
      });
    } catch (error) {
      transientError = error;
    }
    if (
      !transientError ||
      !/try again later/i.test(transientError.message) ||
      transientSends !== 0 ||
      !getLiveMap('live-posted-2') ||
      listChannelLiveMaps('chan-live').length !== 1
    ) {
      throw new Error('Post Live Map removed the row or replaced the message on a transient edit failure');
    }
    let switched = null;
    await communityComponent.execute({
      ...ctx,
      args: ['section'],
      values: ['warmap'],
      panel: (id, params) => {
        switched = { id, params };
        return switched;
      },
    });
    if (switched?.id !== 'community' || switched.params.section !== 'warmap') {
      throw new Error('community section switch did not open the war map');
    }
    let refreshedPanel = null;
    await navComponent.execute({
      ...ctx,
      args: ['refresh', 'community', 'warmap'],
      panel: (id, params) => {
        refreshedPanel = { id, params };
        return refreshedPanel;
      },
    });
    if (refreshedPanel?.id !== 'community' || refreshedPanel.params.section !== 'warmap') {
      throw new Error('panel refresh did not keep the active community section');
    }
  });

  await okAsync('map maker parses descriptions, writes boot commands and draws a preview', async () => {
    const preset = (id) => parseMapDescription(MAP_DESCRIPTION_PRESETS.find((entry) => entry.id === id).description);
    const snowy = preset('snowy-rivers');
    if (snowy.terrain !== 'mountainous' || snowy.island !== 'large' || snowy.biomes.arctic < 0.55 || !snowy.rivers) {
      throw new Error(`snowy preset parsed wrong: ${JSON.stringify(snowy)}`);
    }
    const desert = preset('flat-desert');
    if (desert.terrain !== 'flat' || desert.roads !== false || desert.biomes.arid < 0.65) {
      throw new Error(`flat desert parsed wrong: ${JSON.stringify(desert)}`);
    }
    const green = preset('small-green');
    if (green.island !== 'small' || green.biomes.temperate < 0.55 || !green.lakes) {
      throw new Error(`small green island parsed wrong: ${JSON.stringify(green)}`);
    }
    const even = preset('even-rocky');
    if (
      even.terrain !== 'hilly' ||
      even.coast !== 'rocky' ||
      !['arid', 'temperate', 'tundra', 'arctic'].every((key) => even.biomes[key] === 0.25)
    ) {
      throw new Error(`even rocky preset parsed wrong: ${JSON.stringify(even)}`);
    }
    const arch = preset('tundra-archipelago');
    if (arch.island !== 'archipelago' || arch.coast !== 'flooded' || arch.biomes.tundra < 0.4 || arch.biomes.arctic < 0.4) {
      throw new Error(`archipelago preset parsed wrong: ${JSON.stringify(arch)}`);
    }

    const desertCommands = buildBootCommands(desert);
    if (
      !desertCommands.every((line) => line.startsWith('--')) ||
      !desertCommands.includes('--terrain.noise_base_shape oct=1,freq=0,amp=0,offset=0') ||
      !desertCommands.includes('--road.enable_road 0')
    ) {
      throw new Error(`flat desert boot commands are wrong: ${JSON.stringify(desertCommands)}`);
    }
    const commandBiomes = desertCommands
      .filter((line) => line.startsWith('--biome.percentage_'))
      .map((line) => Number(line.split(' ')[1]));
    if (
      commandBiomes.length !== 4 ||
      Math.abs(commandBiomes.reduce((sum, value) => sum + value, 0) - 1) > 0.0001
    ) {
      throw new Error(`biome percentages do not sum to 1: ${JSON.stringify(commandBiomes)}`);
    }
    const rockyCommands = buildBootCommands(even);
    if (!rockyCommands.includes('--decor.place_cliffs 1') || !rockyCommands.some((line) => line.startsWith('--terrain.noise_mountain '))) {
      throw new Error('rocky hilly boot commands are missing cliffs or mountain noise');
    }
    if (MONUMENT_CATEGORIES.length !== 5 || ALL_MONUMENTS.length !== 63 || new Set(MONUMENT_IDS).size !== 63) {
      throw new Error(`monument catalogue is wrong: ${ALL_MONUMENTS.length}`);
    }
  });

  await okAsync('map maker saves plans, syncs server info and renders the panel views', async () => {
    const MAP_GUILD = '920000000000000207';
    const EMPTY_GUILD = '920000000000000208';
    ensureGuild({ id: MAP_GUILD, name: 'Map Maker Smoke' });
    ensureGuild({ id: EMPTY_GUILD, name: 'Map Maker Empty' });
    const snowyPreset = MAP_DESCRIPTION_PRESETS.find((entry) => entry.id === 'snowy-rivers');
    const plan = createMapPlan({
      guildId: MAP_GUILD,
      description: snowyPreset.description,
      worldSize: 4500,
      seed: '11412',
      host: 'nitrado',
      createdBy: ALICE,
      now: NOW,
    });
    const view = buildMapPlanView(plan);
    if (
      view.worldSizeLabel !== '4.5k' ||
      view.gridMax !== 'AD29' ||
      view.monuments.length !== ALL_MONUMENTS.length ||
      view.commands.length < 15
    ) {
      throw new Error(`map plan view is wrong: ${JSON.stringify({ size: view.worldSizeLabel, grid: view.gridMax, mons: view.monuments.length })}`);
    }
    const png = buildMapMakerPng(view, { size: 480 }).png;
    if (png.length < 2000 || png[0] !== 0x89 || png[1] !== 0x50) throw new Error('map maker preview PNG is invalid');
    const file = buildBootCommandsFile(view, view);
    if (
      !file.includes('Seed: 11412') ||
      !file.includes('4.5k') ||
      !file.includes('--biome.percentage_artic') ||
      !file.includes('Monuments (63/63 selected)')
    ) {
      throw new Error('map boot command file is missing data');
    }
    if (!/WARNING: Rust world-generation commands can break a map/i.test(file) || !/test server first/i.test(file) || !/full backup/i.test(file)) {
      throw new Error('map boot command file is missing the map break warning');
    }

    const updated = updateMapPlan(
      MAP_GUILD,
      plan.id,
      { worldSize: 3500, seed: '1263339660', monuments: ['launch-site', 'outpost'], host: 'gportal' },
      { now: NOW + 10 },
    );
    if (
      updated.worldSize !== 3500 ||
      updated.seed !== '1263339660' ||
      updated.monuments.length !== 2 ||
      buildMapPlanView(updated).gridMax !== 'W22'
    ) {
      throw new Error(`map plan update failed: ${JSON.stringify(updated)}`);
    }
    let badSeed = false;
    try {
      createMapPlan({ guildId: MAP_GUILD, description: 'Small green island with lakes', seed: 'abc' });
    } catch {
      badSeed = true;
    }
    if (!badSeed) throw new Error('non-numeric map seed was accepted');

    const ctx = {
      guildId: MAP_GUILD,
      userId: ALICE,
      grants: new Set(['admin']),
      guildConfig: { channels: {} },
    };
    const overview = await communityPanel.render({ ctx, params: { section: 'mapmaker', plan: plan.id } });
    if (payloadLimitIssues(overview).length > 0) {
      throw new Error(`map maker panel payload issue: ${payloadLimitIssues(overview).join(', ')}`);
    }
    if (
      overview.files?.length !== 2 ||
      overview.files[0].name !== 'map-maker.png' ||
      overview.files[1].name !== 'map-boot-commands.txt' ||
      overview.components.length > 5
    ) {
      throw new Error('map maker panel attachments or rows are wrong');
    }
    if (!/can break a map/i.test(JSON.stringify(overview.embeds)) || !/test server first/i.test(JSON.stringify(overview.embeds))) {
      throw new Error('map maker panel is missing the map break warning');
    }
    const monumentsView = await communityPanel.render({
      ctx,
      params: { section: 'mapmaker', plan: plan.id, cat: 'major' },
    });
    if (
      payloadLimitIssues(monumentsView).length > 0 ||
      monumentsView.components.length > 5 ||
      !JSON.stringify(monumentsView.embeds).includes('Monuments')
    ) {
      throw new Error('map maker monuments view is wrong');
    }
    const emptyView = await communityPanel.render({ ctx: { ...ctx, guildId: EMPTY_GUILD }, params: { section: 'mapmaker' } });
    if (payloadLimitIssues(emptyView).length > 0 || emptyView.files?.length) {
      throw new Error('map maker intro view is wrong');
    }
    const nonStaff = await communityPanel.render({ ctx: { ...ctx, grants: new Set(['player']) }, params: { section: 'mapmaker' } });
    if (!JSON.stringify(nonStaff.embeds).includes('staff tool')) {
      throw new Error('map maker did not block non-staff');
    }

    const panelCalls = [];
    let modalShown = null;
    const adminCtx = {
      ...ctx,
      panel: (id, params) => {
        panelCalls.push({ id, params });
        return { id, params };
      },
      modal: (builder) => {
        modalShown = builder;
        return { modal: true };
      },
    };
    await communityComponent.execute({ ...adminCtx, args: ['mapbuild', 'new'], isModal: false });
    if (!modalShown) throw new Error('Build Map did not open the description modal');
    await communityComponent.execute({
      ...adminCtx,
      args: ['mapbuild', 'new'],
      isModal: true,
      option: (name) =>
        ({ description: 'Flat desert for PvP, no roads', worldsize: '4500', seed: '11442', host: 'nitrado' })[name] ?? null,
    });
    const builtId = panelCalls.at(-1)?.params?.plan;
    const built = getMapPlan(MAP_GUILD, builtId);
    if (
      !built ||
      built.worldSize !== 4500 ||
      built.seed !== '11442' ||
      built.host !== 'nitrado' ||
      built.settings.terrain !== 'flat' ||
      built.settings.roads !== false
    ) {
      throw new Error(`Build Map did not save the plan: ${JSON.stringify(built)}`);
    }
    const countBeforeEdit = listMapPlans(MAP_GUILD).length;
    await communityComponent.execute({
      ...adminCtx,
      args: ['mapbuild', built.id],
      isModal: true,
      option: (name) =>
        ({ description: 'Small green island with lakes', worldsize: '3000', seed: '999', host: 'gportal' })[name] ?? null,
    });
    const editedBuilt = getMapPlan(MAP_GUILD, built.id);
    if (
      listMapPlans(MAP_GUILD).length !== countBeforeEdit ||
      !editedBuilt ||
      editedBuilt.description !== 'Small green island with lakes' ||
      editedBuilt.worldSize !== 3000 ||
      editedBuilt.seed !== '999' ||
      editedBuilt.monuments.length !== built.monuments.length
    ) {
      throw new Error('Build Map on an existing plan did not update it in place');
    }

    await communityComponent.execute({ ...adminCtx, args: ['mapmoncat', built.id], values: ['bunkers'] });
    if (panelCalls.at(-1)?.params?.cat !== 'bunkers') throw new Error('monument category switch failed');
    await communityComponent.execute({
      ...adminCtx,
      args: ['mapmonsave', built.id, 'bunkers'],
      values: ['entrance-bunker-a', 'entrance-bunker-b'],
    });
    let saved = getMapPlan(MAP_GUILD, built.id);
    if (
      !saved.monuments.includes('entrance-bunker-a') ||
      saved.monuments.includes('entrance-bunker-c') ||
      saved.monuments.length !== ALL_MONUMENTS.length - 2
    ) {
      throw new Error(`monument selection failed: ${JSON.stringify(saved.monuments.slice(-6))}`);
    }
    await communityComponent.execute({ ...adminCtx, args: ['mapmonclear', built.id, 'bunkers'] });
    saved = getMapPlan(MAP_GUILD, built.id);
    if (MONUMENT_CATEGORIES.find((entry) => entry.id === 'bunkers').items.some((item) => saved.monuments.includes(item.id))) {
      throw new Error('Clear Category did not clear bunkers');
    }
    await communityComponent.execute({ ...adminCtx, args: ['mapmonall', built.id, 'bunkers'] });
    saved = getMapPlan(MAP_GUILD, built.id);
    if (saved.monuments.length !== ALL_MONUMENTS.length) throw new Error('Select All in Category failed');
    await communityComponent.execute({ ...adminCtx, args: ['mapmonallall', built.id] });
    if (getMapPlan(MAP_GUILD, built.id).monuments.length !== ALL_MONUMENTS.length) {
      throw new Error('Select All Monuments failed');
    }

    saveGuildMapInfo({ guildId: MAP_GUILD, worldSize: 3500, seed: '1263339660', now: NOW + 20 });
    await communityComponent.execute({ ...adminCtx, args: ['mapuse', built.id] });
    saved = getMapPlan(MAP_GUILD, built.id);
    if (saved.worldSize !== 3500 || saved.seed !== '1263339660') {
      throw new Error('Use Server Map did not sync size and seed');
    }
    await communityComponent.execute({
      ...adminCtx,
      args: ['mapsize', built.id],
      isModal: true,
      option: (name) => ({ worldsize: '2000', seed: '777', host: 'gportal' })[name] ?? null,
    });
    saved = getMapPlan(MAP_GUILD, built.id);
    if (saved.worldSize !== 2000 || saved.seed !== '777' || saved.host !== 'gportal') {
      throw new Error('Seed & Size did not update the plan');
    }
    await communityComponent.execute({ ...adminCtx, args: ['mappreset'], values: ['tundra-archipelago'] });
    const presetPlan = getMapPlan(MAP_GUILD, panelCalls.at(-1)?.params?.plan);
    if (!presetPlan || presetPlan.settings.island !== 'archipelago') {
      throw new Error('description preset did not create a plan');
    }
    if (!listMapPlans(MAP_GUILD).some((entry) => entry.id === presetPlan.id)) {
      throw new Error('saved map plan list is missing the preset plan');
    }
    await communityComponent.execute({ ...adminCtx, args: ['mapdelete', presetPlan.id] });
    if (!getMapPlan(MAP_GUILD, presetPlan.id) || panelCalls.at(-1)?.params?.confirmDelete !== presetPlan.id) {
      throw new Error('Delete Plan did not ask for confirmation');
    }
    const mapConfirmView = await communityPanel.render({ ctx, params: { section: 'mapmaker', plan: presetPlan.id, confirmDelete: presetPlan.id } });
    const mapConfirmText = JSON.stringify(mapConfirmView.components);
    if (!mapConfirmText.includes('mapdeleteconfirm') || !mapConfirmText.includes('mapdeletecancel')) {
      throw new Error('Delete Plan confirm buttons are missing');
    }
    await communityComponent.execute({ ...adminCtx, args: ['mapdeletecancel', presetPlan.id] });
    if (panelCalls.at(-1)?.params?.confirmDelete || panelCalls.at(-1)?.params?.plan !== presetPlan.id) {
      throw new Error('Delete Plan cancel did not return to the plan');
    }
    await communityComponent.execute({ ...adminCtx, args: ['mapdelete', presetPlan.id] });
    await communityComponent.execute({ ...adminCtx, args: ['mapdeleteconfirm', presetPlan.id] });
    if (getMapPlan(MAP_GUILD, presetPlan.id) || !deleteMapPlan(MAP_GUILD, built.id)) {
      throw new Error('Delete Plan did not remove the plan');
    }
  });
}
