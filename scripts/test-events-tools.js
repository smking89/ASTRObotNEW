import { ensureGuild, getGuildSettings, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { getKitClaim, recordKitClaim } from '../src/db/repositories/kit-claims.js';
import { clearCooldown, getCooldown, setCooldown } from '../src/db/repositories/unified-actions.js';
import { activeTheBoothRound } from '../src/services/the-booth-service.js';
import { getDb } from '../src/db/index.js';
import {
  CUSTOM_EVENT_TYPES,
  activeCustomEvent,
  activeCustomEvents,
  addNodeHousePoint,
  advanceRallyCheckpoint,
  buildEventSpawnCommands,
  buildEventZoneCommands,
  buildNodeHouseCommands,
  buildNodePyramidCommands,
  claimTreasureEvent,
  createEventZone,
  parseModifierList,
  parseWipeTimetable,
  customEventProblems,
  eventDef,
  finishBridgeEvent,
  finishCustomEvent,
  getCustomEvent,
  getCustomEventConfig,
  customEventParticipants,
  handleEventChat,
  handleEventKill,
  joinCustomEvent,
  joinEventPlayer,
  leaveCustomEvent,
  listEventSignups,
  saveCustomEventConfig,
  saveEventPoint,
  startCustomEvent,
  tickCustomEvents,
} from '../src/services/custom-event-service.js';
import { EventScheduler, evaluateTriggerGate } from '../src/services/event-scheduler.js';
import { importEventConfigText } from '../src/services/event-config-import.js';
import {
  LobbyManager,
  cancelEventLobby,
  lobbyStateFor,
  openEventLobby,
  startConfiguredEvent,
} from '../src/services/event-lobby-service.js';
import { assertFeatureRole, roleGateError } from '../src/services/role-gate-service.js';
import { PermissionError, ValidationError, userMessageFor } from '../src/core/errors.js';
import { CommandScheduler, RCON_COMMAND_DELAY_MS } from '../src/services/rcon/client.js';
import { parseLine, parseQuickChatTrigger, weaponMatchesTier } from '../src/services/rcon/parser.js';
import { balances } from '../src/services/economy-service.js';
import { clearCooldowns, cooldownSummary } from '../src/services/cooldown-service.js';
import { markServerClaim, serverCooldownLeft } from '../src/services/kit-service.js';
import {
  activeMintedVote,
  castMintedVote,
  finalizeDueMintedVotes,
  mintedVoteTally,
  startMintedVote,
} from '../src/services/minted-vote-service.js';
import { assertManualMintAllowed } from '../src/services/economy-service.js';
import configEditor from '../src/components/config-editor.js';
import mintPanel from '../src/components/mint-panel.js';
import eventsPanel from '../src/panels/events.js';
import eventsConfigPanel from '../src/panels/events-config.js';
import eventsConfigComponent from '../src/components/events-config.js';
import currencyVotePanel from '../src/panels/currency-vote.js';

/**
 * Smoke coverage for custom events, The Booth integration, cooldown resets,
 * and the minted-currency owner/vote rules.
 */
export async function testEventsTools({ ok, okAsync, registry }) {
  const EVENT_GUILD = '920000000000000101';
  const VOTE_GUILD = '920000000000000102';
  const VOTE_FAIL_GUILD = '920000000000000103';
  const OWNER_GUILD = '920000000000000104';
  const ALICE = '220000000000000101';
  const BOB = '220000000000000102';
  const CAROL = '220000000000000103';

  await okAsync('custom event points, pyramid layout and Gather POS panels work', async () => {
    ensureGuild({ id: EVENT_GUILD, name: 'Events Smoke' });
    maximizeEventConfig(EVENT_GUILD, 'node_pyramid', { prize: 100, durationMinutes: 5 });
    saveEventPoint({ guildId: EVENT_GUILD, type: 'node_pyramid', point: 'center', x: 10, y: 20, z: 30 });
    saveEventPoint({ guildId: EVENT_GUILD, type: 'bridge_building', point: 'start', x: 1, y: 2, z: 3 });
    saveEventPoint({ guildId: EVENT_GUILD, type: 'bridge_building', point: 'finish', x: 50, y: 10, z: 50 });
    saveCustomEventConfig(EVENT_GUILD, 'bridge_building', { enabled: true, prize: 250, durationMinutes: 10, radius: 12 });

    if (!eventDef('node_pyramid') || !eventDef('bridge_building') || !eventDef('gun_game') || !eventDef('docked_cargo')) {
      throw new Error('one of the custom event definitions is missing');
    }
    const requiredTypes = ['node_pyramid', 'node_houses', 'bridge_building', 'gun_game', 'docked_cargo', 'alpha_pack', 'shark_infestation', 'boss_madness', 'most_wanted', 'fallout_nuke', 'booth'];
    if (CUSTOM_EVENT_TYPES.length < requiredTypes.length || requiredTypes.some((type) => !CUSTOM_EVENT_TYPES.includes(type))) {
      throw new Error(`event catalogue is incomplete: ${CUSTOM_EVENT_TYPES.join(',')}`);
    }
    const nodeConfig = getCustomEventConfig(EVENT_GUILD, 'node_pyramid');
    if (nodeConfig.center?.x !== 10 || nodeConfig.center?.z !== 30) throw new Error('Gather POS center was not saved');
    const bridgeConfig = getCustomEventConfig(EVENT_GUILD, 'bridge_building');
    if (bridgeConfig.start?.x !== 1 || bridgeConfig.finish?.x !== 50) throw new Error('Bridge start/finish points were not saved');
    if (customEventProblems('bridge_building', { ...bridgeConfig, finish: null }).length === 0) {
      throw new Error('bridge without a finish point must not be ready');
    }
    if (customEventProblems('bridge_building', bridgeConfig).length !== 0) throw new Error('ready bridge config was refused');

    const pyramid = buildNodePyramidCommands({ center: nodeConfig.center, layers: 3, spacing: 4 });
    if (pyramid.length !== 14) throw new Error(`pyramid should have 14 nodes, got ${pyramid.length}`);
    if (!pyramid.every((command) => command.startsWith('entity.spawn '))) throw new Error('pyramid command is wrong');

    const playerCtx = {
      guildId: EVENT_GUILD,
      userId: ALICE,
      guild: { name: 'Events Smoke', ownerId: ALICE, channels: {} },
      guildConfig: getGuildSettings(EVENT_GUILD),
      grants: new Set(['player']),
    };
    const panel = await eventsPanel.render({ ctx: playerCtx, params: { event: 'bridge_building' } });
    const json = JSON.stringify(panel.embeds[0].data);
    if (!json.includes('Bridge Building')) throw new Error('events panel missing selected event');
    const customIds = panel.components.flatMap((row) => row.toJSON().components ?? []).map((part) => part.custom_id ?? '');
    if (!customIds.some((id) => id.includes('events:join'))) throw new Error('events panel missing Join');
    const options = panel.components[0].toJSON().components[0].options.map((option) => option.value);
    if (!options.includes('booth') || !options.includes('gun_game') || !options.includes('docked_cargo')) {
      throw new Error(`events select missing types: ${options.join(',')}`);
    }

    const configView = await eventsConfigPanel.render({ ctx: playerCtx, params: { event: 'bridge_building' } });
    const labels = configView.components
      .flatMap((row) => row.toJSON().components ?? [])
      .map((part) => part.label ?? '');
    if (!labels.includes('Gather POS (Start)') || !labels.includes('Gather POS (Finish)')) {
      throw new Error(`Gather POS labels missing: ${labels.join(', ')}`);
    }
    if (!labels.some((label) => label.startsWith('Concurrent:'))) {
      throw new Error(`Concurrent toggle missing: ${labels.join(', ')}`);
    }

    const commands = [];
    const fake = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command === 'playerlist') return JSON.stringify([{ displayname: 'EventSmokePlayer' }]);
        if (command.startsWith('server.printpos')) return '(50, 10, 50)';
        if (command.startsWith('entity.spawn ')) return 'server spawned stone-ore[9001] at (0, 0, 0)';
        return '';
      },
    };
    upsertLink({ guildId: EVENT_GUILD, userId: ALICE, platform: 'xbox', gamertag: 'EventSmokePlayer' });
    joinCustomEvent({ guildId: EVENT_GUILD, type: 'node_pyramid', userId: ALICE });
    if (listEventSignups(EVENT_GUILD, 'node_pyramid').length !== 1) throw new Error('event signup was not stored');
    const started = await startCustomEvent({
      guildId: EVENT_GUILD,
      type: 'node_pyramid',
      actorId: ALICE,
      connection: fake,
    });
    if (!activeCustomEvent(EVENT_GUILD) || started.spawned !== 14) {
      throw new Error(`node pyramid did not start correctly: ${JSON.stringify({ spawned: started.spawned })}`);
    }
    if (!commands.some((command) => command.includes('global.teleportpos') && command.includes('EventSmokePlayer'))) {
      throw new Error('event participants were not teleported');
    }
    await finishCustomEvent({ guildId: EVENT_GUILD, actorId: ALICE, connection: fake });
    if (activeCustomEvent(EVENT_GUILD)) throw new Error('event did not end');

    joinCustomEvent({ guildId: EVENT_GUILD, type: 'bridge_building', userId: ALICE });
    await startCustomEvent({ guildId: EVENT_GUILD, type: 'bridge_building', actorId: ALICE, connection: fake });
    const balanceBefore = balances(EVENT_GUILD, ALICE).wallet;
    const finished = await finishBridgeEvent({ guildId: EVENT_GUILD, userId: ALICE, connection: fake });
    if (finished.paid !== 250 || balances(EVENT_GUILD, ALICE).wallet !== balanceBefore + 250) {
      throw new Error(`bridge finish payout is wrong: ${JSON.stringify(finished)}`);
    }

    joinCustomEvent({ guildId: EVENT_GUILD, type: 'booth', userId: BOB });
    if (!leaveCustomEvent({ guildId: EVENT_GUILD, type: 'booth', userId: BOB })) throw new Error('booth signup did not leave');
    if (activeTheBoothRound(EVENT_GUILD)) throw new Error('no booth round should be running');

    const boothPanel = await registry.panels.get('the-booth').render({ ctx: playerCtx, params: {} });
    if (!JSON.stringify(boothPanel.embeds[0].data).includes('The Booth')) throw new Error('Booth panel no longer renders');
    if (registry.commands.get('the-booth')) throw new Error('/the-booth command was not removed');
    if (!registry.commands.get('events')) throw new Error('/events command is not registered');
  });

  await okAsync('cooldown reset clears one player or all players', async () => {
    const COOLDOWN_GUILD = '920000000000000105';
    ensureGuild({ id: COOLDOWN_GUILD, name: 'Cooldown Smoke' });
    const now = Date.now();
    setCooldown({ guildId: COOLDOWN_GUILD, userId: ALICE, actionKey: 'tp_home', expiresAt: now + 60_000 });
    recordKitClaim({ guildId: COOLDOWN_GUILD, userId: ALICE, kitKey: 'starter' });
    recordKitClaim({ guildId: COOLDOWN_GUILD, userId: BOB, kitKey: 'starter' });
    markServerClaim(COOLDOWN_GUILD, { name: 'shared-kit' });
    if (serverCooldownLeft(COOLDOWN_GUILD, { name: 'shared-kit', serverCooldownMinutes: 10 }) <= 0) {
      throw new Error('shared kit claim was not recorded');
    }

    const single = clearCooldowns({ guildId: COOLDOWN_GUILD, userId: ALICE });
    if (single.cooldowns !== 1 || single.kitClaims !== 1) throw new Error(`single reset count is wrong: ${JSON.stringify(single)}`);
    if (getCooldown(COOLDOWN_GUILD, ALICE, 'tp_home') || getKitClaim(COOLDOWN_GUILD, ALICE, 'starter')) {
      throw new Error('player cooldowns were not cleared');
    }
    if (!getKitClaim(COOLDOWN_GUILD, BOB, 'starter')) throw new Error('other player kit claim was cleared by mistake');

    const all = clearCooldowns({ guildId: COOLDOWN_GUILD, all: true });
    if (all.kitClaims !== 1 || all.serverClaims !== 1) throw new Error(`all reset count is wrong: ${JSON.stringify(all)}`);
    if (getKitClaim(COOLDOWN_GUILD, BOB, 'starter')) throw new Error('all kit claims were not cleared');
    if (serverCooldownLeft(COOLDOWN_GUILD, { name: 'shared-kit', serverCooldownMinutes: 10 }) !== 0) {
      throw new Error('server kit cooldown was not cleared');
    }
    if (!cooldownSummary(all).includes('server kit cooldown')) throw new Error('cooldown summary text is wrong');

    const command = registry.commands.get('reset-cooldowns');
    if (!command) throw new Error('/reset-cooldowns is not registered');
    const replies = [];
    await command.execute({
      guildId: COOLDOWN_GUILD,
      userId: ALICE,
      userOption: () => ({ id: BOB }),
      option: (name) => (name === 'all' ? false : null),
      reply: async (payload) => replies.push(payload),
    });
    if (!JSON.stringify(replies[0]).includes('Wiped cooldown timers')) throw new Error('reset command did not reply');

    assertManualMintAllowed(COOLDOWN_GUILD);
    setCooldown({ guildId: COOLDOWN_GUILD, userId: ALICE, actionKey: 'tp_home', expiresAt: now + 60_000 });
    clearCooldown(COOLDOWN_GUILD, ALICE, 'tp_home');
  });

  await okAsync('minted currency is owner-only and removal needs a 60% vote', async () => {
    ensureGuild({ id: OWNER_GUILD, name: 'Owner Guard Smoke' });
    patchGuildSetting(OWNER_GUILD, 'economy.minted', false, { actorId: ALICE });
    const baseCtx = {
      guildId: OWNER_GUILD,
      userId: BOB,
      guild: { ownerId: ALICE },
      guildConfig: getGuildSettings(OWNER_GUILD),
      args: ['field', 'config', 'shop', 'economy.minted'],
      values: [],
      isModal: false,
      isComponent: true,
      async panel() {},
    };

    let nonOwnerMessage = '';
    try {
      await configEditor.execute(baseCtx);
    } catch (error) {
      nonOwnerMessage = error.message;
    }
    if (!/Only the server owner/.test(nonOwnerMessage)) throw new Error(`non-owner minted toggle was not refused: ${nonOwnerMessage}`);

    const ownerCtx = { ...baseCtx, userId: ALICE };
    await configEditor.execute(ownerCtx);
    if (!getGuildSettings(OWNER_GUILD).economy.minted) throw new Error('owner could not turn minted currency on');

    let removalMessage = '';
    try {
      await configEditor.execute({ ...ownerCtx, guildConfig: getGuildSettings(OWNER_GUILD) });
    } catch (error) {
      removalMessage = error.message;
    }
    if (!/removal vote/.test(removalMessage)) throw new Error(`direct minted removal was not refused: ${removalMessage}`);

    let blockedGive = '';
    try {
      assertManualMintAllowed(OWNER_GUILD);
    } catch (error) {
      blockedGive = error.message;
    }
    if (!/cannot be given/.test(blockedGive)) throw new Error(`minted giving was not blocked: ${blockedGive}`);

    const nonOwnerVoteReplies = [];
    let nonOwnerVote = '';
    try {
      await mintPanel.execute({
        guildId: OWNER_GUILD,
        userId: BOB,
        guild: { ownerId: ALICE, channels: { fetch: async () => null } },
        client: { channels: { fetch: async () => null } },
        channelId: null,
        args: ['startvote'],
        reply: async (payload) => nonOwnerVoteReplies.push(payload),
        panel: async () => null,
      });
    } catch (error) {
      nonOwnerVote = error.message;
    }
    if (!/Only the server owner/.test(nonOwnerVote)) throw new Error(`non-owner vote start was not refused: ${nonOwnerVote}`);

    ensureGuild({ id: VOTE_GUILD, name: 'Vote Pass Smoke' });
    patchGuildSetting(VOTE_GUILD, 'economy.minted', true, { actorId: ALICE });
    const vote = startMintedVote({ guildId: VOTE_GUILD, actorId: ALICE, channelId: null });
    castMintedVote({ guildId: VOTE_GUILD, userId: ALICE, choice: 'yes' });
    castMintedVote({ guildId: VOTE_GUILD, userId: BOB, choice: 'yes' });
    castMintedVote({ guildId: VOTE_GUILD, userId: CAROL, choice: 'no' });
    const passTally = mintedVoteTally(activeMintedVote(VOTE_GUILD));
    if (passTally.yes !== 2 || passTally.no !== 1 || !passTally.passed) throw new Error(`vote tally is wrong: ${JSON.stringify(passTally)}`);
    await finalizeDueMintedVotes({ now: vote.expires_at - 1 });
    if (!getGuildSettings(VOTE_GUILD).economy.minted) throw new Error('vote closed before its deadline');
    await finalizeDueMintedVotes({ now: vote.expires_at + 1 });
    if (getGuildSettings(VOTE_GUILD).economy.minted) throw new Error('passed vote did not remove minted currency');

    ensureGuild({ id: VOTE_FAIL_GUILD, name: 'Vote Fail Smoke' });
    patchGuildSetting(VOTE_FAIL_GUILD, 'economy.minted', true, { actorId: ALICE });
    const failVote = startMintedVote({ guildId: VOTE_FAIL_GUILD, actorId: ALICE });
    castMintedVote({ guildId: VOTE_FAIL_GUILD, userId: ALICE, choice: 'yes' });
    castMintedVote({ guildId: VOTE_FAIL_GUILD, userId: BOB, choice: 'no' });
    const failTally = mintedVoteTally(activeMintedVote(VOTE_FAIL_GUILD));
    if (failTally.passed) throw new Error('50% vote must not pass');
    await finalizeDueMintedVotes({ now: failVote.expires_at + 1 });
    if (!getGuildSettings(VOTE_FAIL_GUILD).economy.minted) throw new Error('failed vote removed minted currency');

    const votePanel = await currencyVotePanel.render({
      ctx: { guildId: VOTE_GUILD, userId: ALICE, guild: { ownerId: ALICE }, guildConfig: getGuildSettings(VOTE_GUILD), grants: new Set(['player']) },
      params: {},
    });
    if (!JSON.stringify(votePanel.embeds[0].data).includes('Minted currency')) throw new Error('currency vote panel missing title');
  });

  await okAsync('RCON command queue enforces the 200ms gap and preserves order', async () => {
    if (RCON_COMMAND_DELAY_MS !== 200) throw new Error(`queue delay is ${RCON_COMMAND_DELAY_MS}, expected 200`);
    const scheduler = new CommandScheduler({ delayMs: RCON_COMMAND_DELAY_MS });
    const stamps = [];
    const order = [];
    // The scheduler timer is unref'd like the live client; keep the test event
    // loop alive until both queued commands finish.
    const keepAlive = setInterval(() => {}, 1000);
    try {
      await Promise.all([
        scheduler.schedule(async () => {
          stamps.push(Date.now());
          order.push('a');
        }),
        scheduler.schedule(async () => {
          stamps.push(Date.now());
          order.push('b');
        }),
      ]);
    } finally {
      clearInterval(keepAlive);
    }
    if (order.join(',') !== 'a,b') throw new Error(`queue order is wrong: ${order.join(',')}`);
    if (stamps[1] - stamps[0] < 180) throw new Error(`commands were sent ${stamps[1] - stamps[0]}ms apart`);
  });

  await okAsync('Quick Chat parser and weapon tier matcher work', async () => {
    const triggers = { joinPhrases: ["Let's go!", 'join'], leavePhrases: ['No', 'leave'] };
    if (parseQuickChatTrigger("Let's go!", triggers) !== 'join') throw new Error('Quick Chat join phrase failed');
    if (parseQuickChatTrigger("[QC] Let's go!", triggers) !== 'join') throw new Error('[QC] Quick Chat join phrase failed');
    if (parseQuickChatTrigger('No', triggers) !== 'leave') throw new Error('Quick Chat leave phrase failed');
    if (parseQuickChatTrigger('[QC] No', triggers) !== 'leave') throw new Error('[QC] Quick Chat leave phrase failed');
    if (parseQuickChatTrigger('join', triggers) !== 'join') throw new Error('global chat join failed');
    if (parseQuickChatTrigger('Nothing here', triggers) !== null) throw new Error('ordinary chat triggered an event');
    const exactOnly = { joinPhrases: ['Good Job'], leavePhrases: ['Nice'] };
    if (parseQuickChatTrigger('Nice shot', exactOnly) !== null) throw new Error('ordinary chat line matched the leave trigger');
    if (parseQuickChatTrigger('Good Job everyone', exactOnly) !== null) throw new Error('ordinary chat line matched the join trigger');
    if (parseQuickChatTrigger('Nice', exactOnly) !== 'leave' || parseQuickChatTrigger('Good Job', exactOnly) !== 'join') {
      throw new Error('exact Quick Chat trigger did not match');
    }
    if (!weaponMatchesTier('AK-47', 'rifle.ak')) throw new Error('AK-47 tier mismatch');
    if (!weaponMatchesTier('Hunting Bow', 'bow.hunting')) throw new Error('bow tier mismatch');
    if (weaponMatchesTier('Rock', 'rifle.ak')) throw new Error('wrong weapon matched a tier');
    const liveLine = parseLine('EventGunBob was killed by EventGunAlice');
    if (liveLine?.weapon !== 'Unknown' || !weaponMatchesTier(liveLine.weapon, 'rock')) {
      throw new Error('live kill line without a weapon did not count for Gun Game');
    }
  });

  await okAsync('Node Houses, Gun Game, Most Wanted, chat triggers and auto triggers work', async () => {
    const ENGINE_GUILD = '920000000000000106';
    ensureGuild({ id: ENGINE_GUILD, name: 'Event Engine Smoke' });
    upsertLink({ guildId: ENGINE_GUILD, userId: ALICE, platform: 'xbox', gamertag: 'EventGunAlice' });
    upsertLink({ guildId: ENGINE_GUILD, userId: BOB, platform: 'xbox', gamertag: 'EventGunBob' });
    upsertLink({ guildId: ENGINE_GUILD, userId: CAROL, platform: 'xbox', gamertag: 'EventChatCarol' });
    const commands = [];
    const fake = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command === 'playerlist') return JSON.stringify([{ displayname: 'EventGunAlice' }]);
        if (command.startsWith('entity.spawn ')) return 'server spawned stone-ore[9001] at (0, 0, 0)';
        if (command.startsWith('server.printpos')) return '(10, 10, 10)';
        return 'Command executed';
      },
    };

    saveCustomEventConfig(ENGINE_GUILD, 'node_houses', { enabled: true, durationMinutes: 10 });
    addNodeHousePoint({ guildId: ENGINE_GUILD, x: 100, y: 20, z: 100 });
    addNodeHousePoint({ guildId: ENGINE_GUILD, x: 140, y: 20, z: 100 });
    saveCustomEventConfig(ENGINE_GUILD, 'node_houses', {
      options: {
        nodeCount: 4,
        spacing: 2,
        oreRatio: { stone: 100, metal: 0, sulfur: 0 },
        openRfFrequency: 1234,
        closeRfFrequency: 4321,
        warningMinutes: 1,
      },
    });
    const houseConfig = getCustomEventConfig(ENGINE_GUILD, 'node_houses');
    if (customEventProblems('node_houses', houseConfig).length !== 0) throw new Error('Node Houses should be ready with saved houses');
    const houseCommands = buildNodeHouseCommands({
      houses: houseConfig.options.houses,
      oreRatio: houseConfig.options.oreRatio,
      nodeCount: houseConfig.options.nodeCount,
      spacing: houseConfig.options.spacing,
    });
    if (houseCommands.length !== 8 || !houseCommands.every((command) => command.startsWith('entity.spawn stone-ore '))) {
      throw new Error(`Node House commands are wrong: ${houseCommands.length}`);
    }
    const zones = createEventZone({ guildId: ENGINE_GUILD, type: 'node_houses', createdBy: ALICE });
    if (zones.zones.length !== 2) throw new Error(`expected 2 real Node House zones, got ${zones.zones.length}`);
    if (zones.commands.length !== 8 || !zones.commands[0].startsWith('zones.createcustomzone "Node Houses House 1"')) {
      throw new Error('event zones did not build native Rust custom-zone commands');
    }
    const again = createEventZone({ guildId: ENGINE_GUILD, type: 'node_houses', createdBy: ALICE });
    if (again.zones.length !== 0 || again.commands.length !== 0) throw new Error('event zones were duplicated');

    // Nested YAML/JSON aliases normalize to flat fields, preserve unrelated
    // settings, and a later flat edit wins.
    const YAML_GUILD = '920000000000000107';
    ensureGuild({ id: YAML_GUILD, name: 'Event YAML Smoke' });
    saveCustomEventConfig(YAML_GUILD, 'node_houses', {
      options: { leaveMessage: 'KeepLeave {player}', messages: { join: 'NestedJoin {player}' }, triggers: { minPlayers: 3 } },
    });
    const nested = getCustomEventConfig(YAML_GUILD, 'node_houses');
    if (nested.options.joinMessage !== 'NestedJoin {player}' || nested.options.minPlayers !== 3) {
      throw new Error('nested event option aliases did not normalize');
    }
    if (nested.options.leaveMessage !== 'KeepLeave {player}') {
      throw new Error('nested alias erased an unrelated saved message');
    }
    saveCustomEventConfig(YAML_GUILD, 'node_houses', { options: { messages: { start: 'NestedStart {event}' } } });
    const partialNested = getCustomEventConfig(YAML_GUILD, 'node_houses');
    if (partialNested.options.startMessage !== 'NestedStart {event}' || partialNested.options.joinMessage !== 'NestedJoin {player}') {
      throw new Error('partial nested alias replaced unrelated nested fields');
    }
    saveCustomEventConfig(YAML_GUILD, 'node_houses', { options: { joinMessage: 'FlatJoin {player}' } });
    const flattened = getCustomEventConfig(YAML_GUILD, 'node_houses');
    if (flattened.options.joinMessage !== 'FlatJoin {player}' || flattened.options.messages !== undefined) {
      throw new Error('flat event edit was overridden by a stale nested alias');
    }

    // Documented snake_case keys must override inherited defaults and save all fields.
    saveCustomEventConfig(YAML_GUILD, 'node_houses', {
      options: {
        interval_minutes: 25,
        min_server_players: 2,
        trigger_mode: 'OR',
        surge_cooldown_minutes: 9,
        allow_concurrent: true,
        requires_lobby: true,
        lobby_duration_seconds: 90,
        min_participants: 3,
        max_participants: 6,
        cancel_retry_minutes: 12,
        player_cooldown_minutes: 30,
        open_rf_frequency: 4321,
        node_count: 7,
        ore_ratio: { stone: 60, metal: 30, sulfur: 10 },
        messages: { join: 'SnakeJoin {player}' },
      },
    });
    const snake = getCustomEventConfig(YAML_GUILD, 'node_houses').options;
    if (
      snake.intervalMinutes !== 25 ||
      snake.minServerPlayers !== 2 ||
      snake.triggerMode !== 'OR' ||
      snake.surgeCooldownMinutes !== 9 ||
      snake.allowConcurrent !== true ||
      snake.requiresLobby !== true ||
      snake.lobbyDurationSeconds !== 90 ||
      snake.minParticipants !== 3 ||
      snake.maxParticipants !== 6 ||
      snake.cancelRetryMinutes !== 12 ||
      snake.playerCooldownMinutes !== 30 ||
      snake.openRfFrequency !== 4321 ||
      snake.nodeCount !== 7 ||
      snake.oreRatio.stone !== 60 ||
      snake.joinMessage !== 'SnakeJoin {player}' ||
      snake.repeatMinutes !== 25 ||
      snake.minPlayers !== 2 ||
      snake.maxPlayers !== 6
    ) {
      throw new Error(`snake_case event options were not normalized: ${JSON.stringify(snake)}`);
    }

    // Real YAML import: event block with document-style top-level option keys.
    const yamlText = [
      'node_houses:',
      '  enabled: true',
      '  prize: 75',
      '  duration_minutes: 12',
      '  repeat_minutes: 45',
      '  quick_chat_join: "Good Job"',
      '  houses:',
      '    - { x: 100.0, y: 20.0, z: -200.0 }',
      '    - { x: 140.0, y: 20.0, z: -200.0 }',
      '  ore_ratio: { stone: 60, metal: 30, sulfur: 10 }',
      '  node_count: 5',
      '  open_rf_frequency: 1234',
    ].join('\n');
    const yamlImport = importEventConfigText({ guildId: YAML_GUILD, type: 'node_houses', text: yamlText });
    const yamlConfig = getCustomEventConfig(YAML_GUILD, 'node_houses');
    if (
      yamlImport.count !== 1 ||
      !yamlConfig.enabled ||
      yamlConfig.prize !== 75 ||
      yamlConfig.durationMinutes !== 12 ||
      yamlConfig.options.intervalMinutes !== 45 ||
      yamlConfig.options.quickChatJoin !== 'Good Job' ||
      yamlConfig.options.houses.length !== 2 ||
      yamlConfig.options.houses[0].x !== 100 ||
      yamlConfig.options.oreRatio.metal !== 30 ||
      yamlConfig.options.nodeCount !== 5 ||
      yamlConfig.options.openRfFrequency !== 1234 ||
      yamlConfig.options.joinMessage !== 'SnakeJoin {player}'
    ) {
      throw new Error(`YAML import did not save correctly: ${JSON.stringify(yamlConfig)}`);
    }

    // Gun Game: starter loadout, kill-log ladder advance and final kill payout.
    saveCustomEventConfig(ENGINE_GUILD, 'gun_game', {
      enabled: true,
      prize: 500,
      durationMinutes: 20,
      center: { x: 50, y: 10, z: 50 },
      options: { gunLadder: ['rock', 'rifle.ak'] },
    });
    joinCustomEvent({ guildId: ENGINE_GUILD, type: 'gun_game', userId: ALICE });
    joinCustomEvent({ guildId: ENGINE_GUILD, type: 'gun_game', userId: BOB });
    await startCustomEvent({ guildId: ENGINE_GUILD, type: 'gun_game', actorId: ALICE, connection: fake });
    if (!commands.some((command) => command.startsWith('inventory.clear'))) throw new Error('Gun Game did not clear inventory');
    if (!commands.some((command) => command.includes('rock'))) throw new Error('Gun Game did not give the first weapon');
    const outside = await handleEventKill({
      guildId: ENGINE_GUILD,
      event: {
        weapon: 'Rock',
        npc: false,
        coordinates: { x: 500, y: 10, z: 500 },
        killer: { name: 'EventGunAlice' },
        victim: { name: 'EventGunBob' },
      },
      killer: { userId: ALICE, gamertag: 'EventGunAlice' },
      victim: { userId: BOB, gamertag: 'EventGunBob' },
      connection: fake,
    });
    if (outside !== null) throw new Error('Gun Game counted a kill outside the arena');
    const advance = await handleEventKill({
      guildId: ENGINE_GUILD,
      event: { weapon: 'Unknown', npc: false, killer: { name: 'EventGunAlice' }, victim: { name: 'EventGunBob' } },
      killer: { userId: ALICE, gamertag: 'EventGunAlice' },
      victim: { userId: BOB, gamertag: 'EventGunBob' },
      connection: fake,
    });
    if (advance?.action !== 'gun_game_advance' || advance.level !== 1) throw new Error(`Gun Game advance failed: ${JSON.stringify(advance)}`);
    if (!commands.some((command) => command.includes('rifle.ak'))) throw new Error('Gun Game did not give the next tier');
    const balanceBefore = balances(ENGINE_GUILD, ALICE).wallet;
    const win = await handleEventKill({
      guildId: ENGINE_GUILD,
      event: { weapon: 'AK-47', npc: false, killer: { name: 'EventGunAlice' }, victim: { name: 'EventGunBob' } },
      killer: { userId: ALICE, gamertag: 'EventGunAlice' },
      victim: { userId: BOB, gamertag: 'EventGunBob' },
      connection: fake,
    });
    if (win?.action !== 'gun_game_win' || activeCustomEvent(ENGINE_GUILD)) throw new Error('Gun Game final kill did not end the event');
    if (balances(ENGINE_GUILD, ALICE).wallet !== balanceBefore + 500) throw new Error('Gun Game winner was not paid');

    // Most Wanted: random online target, then killer payout via kill-log hook.
    saveCustomEventConfig(ENGINE_GUILD, 'most_wanted', { enabled: true, prize: 300, durationMinutes: 15 });
    const manager = { onlinePlayers: () => ['eventgunalice'], connectionFor: () => fake };
    await startCustomEvent({ guildId: ENGINE_GUILD, type: 'most_wanted', actorId: ALICE, connection: fake, rconManager: manager });
    const wanted = activeCustomEvent(ENGINE_GUILD);
    if (wanted?.state?.targetUserId !== ALICE) throw new Error(`Most Wanted picked the wrong target: ${JSON.stringify(wanted?.state)}`);
    const bobBefore = balances(ENGINE_GUILD, BOB).wallet;
    const bounty = await handleEventKill({
      guildId: ENGINE_GUILD,
      event: { npc: false, killer: { name: 'EventGunBob' }, victim: { name: 'EventGunAlice' } },
      killer: { userId: BOB, gamertag: 'EventGunBob' },
      victim: { userId: ALICE, gamertag: 'EventGunAlice' },
      connection: fake,
    });
    if (bounty?.action !== 'most_wanted_kill' || activeCustomEvent(ENGINE_GUILD)) throw new Error('Most Wanted kill did not end the event');
    if (balances(ENGINE_GUILD, BOB).wallet !== bobBefore + 300) throw new Error('Most Wanted killer was not paid');

    // Global chat / Quick Chat join and leave while an event is running.
    saveCustomEventConfig(ENGINE_GUILD, 'node_pyramid', {
      enabled: true,
      durationMinutes: 10,
      center: { x: 10, y: 20, z: 30 },
      options: { quickChatJoin: 'Good Job', quickChatLeave: 'Nice', globalChatJoin: true, repeatMinutes: 0, minPlayers: 0 },
    });
    await startCustomEvent({ guildId: ENGINE_GUILD, type: 'node_pyramid', actorId: ALICE, connection: fake });
    const chatJoin = await handleEventChat({
      guildId: ENGINE_GUILD,
      gamertag: 'EventChatCarol',
      message: 'Good Job',
      connection: fake,
    });
    if (chatJoin?.action !== 'join' || !chatJoin.joined) throw new Error(`Quick Chat join failed: ${JSON.stringify(chatJoin)}`);
    if (activeCustomEvent(ENGINE_GUILD)?.participants.length !== 1) throw new Error('Quick Chat join did not add participant');
    const chatLeave = await handleEventChat({
      guildId: ENGINE_GUILD,
      gamertag: 'EventChatCarol',
      message: 'Nice',
      connection: fake,
    });
    if (chatLeave?.action !== 'leave' || !chatLeave.removed) throw new Error(`Quick Chat leave failed: ${JSON.stringify(chatLeave)}`);
    if (activeCustomEvent(ENGINE_GUILD)?.participants.length !== 0) throw new Error('Quick Chat leave did not remove participant');
    await finishCustomEvent({ guildId: ENGINE_GUILD, actorId: ALICE, connection: fake });

    // Concurrent non-major events share the guild only with allowConcurrent,
    // distinct triggers and no open lobby/major event. One chat line still
    // changes one event.
    const CONCURRENT_GUILD = '920000000000000109';
    ensureGuild({ id: CONCURRENT_GUILD, name: 'Concurrent Events Smoke' });
    upsertLink({ guildId: CONCURRENT_GUILD, userId: CAROL, platform: 'xbox', gamertag: 'EventChatCarol' });
    patchGuildSetting(CONCURRENT_GUILD, 'dialARide.quickChatTrigger', 'Ride Please');
    patchGuildSetting(CONCURRENT_GUILD, 'misc.kits', [{ name: 'WaveKit', bind: '', emoteBind: { emote: 'wave' } }]);
    saveCustomEventConfig(CONCURRENT_GUILD, 'docked_cargo', {
      enabled: true,
      durationMinutes: 15,
      center: { x: 5, y: 10, z: 5 },
      options: { allowConcurrent: true, quickChatJoin: 'Docked Ready', quickChatLeave: 'Docked Done' },
    });
    saveCustomEventConfig(CONCURRENT_GUILD, 'alpha_pack', {
      enabled: true,
      durationMinutes: 15,
      center: { x: 15, y: 10, z: 15 },
      options: { allowConcurrent: true, quickChatJoin: 'Alpha Ready', quickChatLeave: 'Alpha Done' },
    });
    await startCustomEvent({ guildId: CONCURRENT_GUILD, type: 'docked_cargo', actorId: ALICE, connection: fake });
    await startCustomEvent({ guildId: CONCURRENT_GUILD, type: 'alpha_pack', actorId: ALICE, connection: fake });
    if (activeCustomEvents(CONCURRENT_GUILD).length !== 2) throw new Error('two concurrent events did not stay active');
    await joinEventPlayer({ guildId: CONCURRENT_GUILD, type: 'docked_cargo', userId: CAROL, client: null, connection: fake, source: 'discord' });

    // Same type, major event and non-concurrent event are blocked.
    const expectsBlocked = async (type, configPatch = {}) => {
      saveCustomEventConfig(CONCURRENT_GUILD, type, { enabled: true, center: { x: 50, y: 10, z: 50 }, ...configPatch });
      try {
        await startCustomEvent({ guildId: CONCURRENT_GUILD, type, actorId: ALICE, connection: fake });
        throw new Error(`${type} started while active events blocked it`);
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error;
      }
    };
    await expectsBlocked('docked_cargo', { options: { allowConcurrent: true } });
    await expectsBlocked('gun_game', { options: { allowConcurrent: true } });
    await expectsBlocked('shark_infestation', { options: { allowConcurrent: false } });
    await expectsBlocked('most_wanted', { options: { allowConcurrent: true, quickChatJoin: 'Docked Ready', quickChatLeave: 'Most Done' } });

    // Trigger collisions with system phrases and between join/leave fail on save.
    for (const [join, leave, needle] of [
      ["Let's go!", 'Fine', 'Dial-A-Ride'],
      ['start', 'Fine', 'Arena control'],
      ['orp set', 'Fine', 'ORP zone trigger'],
      ['I need Wood', 'Fine', 'Link verification'],
      ['I have Hatchet', 'Fine', 'Quick Chat reward'],
      ['Wave', 'Fine', 'Kit WaveKit emote'],
      ['!tpto Someone', 'Fine', 'Teleport/summon command'],
      ['Sorry', 'Fine', 'Panic Button'],
      ['Beta Ready', 'Beta Ready', 'must be different'],
      ['Join', 'Fine', 'event chat alias'],
    ]) {
      let blocked = null;
      try {
        saveCustomEventConfig(CONCURRENT_GUILD, 'node_pyramid', { options: { quickChatJoin: join, quickChatLeave: leave } });
      } catch (error) {
        blocked = error;
      }
      if (!(blocked instanceof ValidationError) || !blocked.message.includes(needle)) {
        throw new Error(`trigger collision was not rejected: ${join}/${leave} -> ${blocked?.message}`);
      }
    }

    // A legacy colliding config can still be disabled without editing triggers.
    saveCustomEventConfig(CONCURRENT_GUILD, 'node_pyramid', {
      center: { x: 1, y: 2, z: 3 },
      options: { quickChatJoin: 'Beta Join', quickChatLeave: 'Beta Leave' },
    });
    getDb()
      .prepare(
        "UPDATE custom_event_configs SET options = json_set(options, '$.quickChatJoin', 'Legacy Clash', '$.quickChatLeave', 'No') WHERE guild_id = ? AND event_type = 'node_pyramid'",
      )
      .run(CONCURRENT_GUILD);
    if (customEventProblems('node_pyramid', getCustomEventConfig(CONCURRENT_GUILD, 'node_pyramid')).length === 0) {
      throw new Error('legacy colliding config did not report a problem');
    }
    const disabledLegacy = saveCustomEventConfig(CONCURRENT_GUILD, 'node_pyramid', { enabled: false });
    if (disabledLegacy.enabled !== false) throw new Error('legacy colliding config could not be disabled');

    // Even with duplicate legacy triggers, one chat line runs one event action.
    getDb()
      .prepare(
        "UPDATE custom_event_configs SET options = json_set(options, '$.quickChatJoin', 'Same Call') WHERE guild_id = ? AND event_type IN ('docked_cargo', 'alpha_pack')",
      )
      .run(CONCURRENT_GUILD);
    const oneAction = await handleEventChat({
      guildId: CONCURRENT_GUILD,
      gamertag: 'EventChatCarol',
      message: 'Same Call',
      connection: fake,
    });
    const activeAfterOne = activeCustomEvents(CONCURRENT_GUILD);
    const dockedAfter = activeAfterOne.find((entry) => entry.event_type === 'docked_cargo');
    const alphaAfter = activeAfterOne.find((entry) => entry.event_type === 'alpha_pack');
    if (oneAction?.eventType !== 'docked_cargo' || dockedAfter.participants.length !== 1 || alphaAfter.participants.length !== 0) {
      throw new Error(`one chat line changed the wrong concurrent events: ${JSON.stringify({ oneAction, docked: dockedAfter.participants.length, alpha: alphaAfter.participants.length })}`);
    }
    await finishCustomEvent({ guildId: CONCURRENT_GUILD, type: 'docked_cargo', actorId: ALICE, connection: fake });
    await finishCustomEvent({ guildId: CONCURRENT_GUILD, type: 'alpha_pack', actorId: ALICE, connection: fake });
    if (activeCustomEvents(CONCURRENT_GUILD).length !== 0) throw new Error('concurrent events did not end by type');

    // The event config panel toggles allowConcurrent without editing YAML.
    let togglePanel = null;
    const toggleCtx = {
      guildId: CONCURRENT_GUILD,
      args: ['concurrent', 'docked_cargo'],
      panel: (id, params) => {
        togglePanel = { id, params };
        return null;
      },
    };
    await eventsConfigComponent.execute(toggleCtx);
    if (getCustomEventConfig(CONCURRENT_GUILD, 'docked_cargo').options.allowConcurrent !== false || togglePanel?.id !== 'events-config') {
      throw new Error('Concurrent toggle did not turn off allowConcurrent');
    }
    await eventsConfigComponent.execute(toggleCtx);
    if (getCustomEventConfig(CONCURRENT_GUILD, 'docked_cargo').options.allowConcurrent !== true) {
      throw new Error('Concurrent toggle did not turn on allowConcurrent');
    }

    // Auto-start by player threshold and interval through the 60-second scheduler.
    const engineScheduler = new EventScheduler({ client: null, rconManager: manager });
    saveCustomEventConfig(ENGINE_GUILD, 'node_pyramid', {
      options: { intervalMinutes: 5, minServerPlayers: 2, triggerMode: 'AND', lastAutoRunAt: 0 },
    });
    await engineScheduler.tick({ now: Date.now(), rconManager: manager, onlineCount: 1, client: null, tickMaintenance: async () => 0 });
    if (activeCustomEvent(ENGINE_GUILD)) throw new Error('event started below the player threshold');
    await engineScheduler.tick({ now: Date.now(), rconManager: manager, onlineCount: 2, client: null, tickMaintenance: async () => 0 });
    if (activeCustomEvent(ENGINE_GUILD)?.event_type !== 'node_pyramid') throw new Error('auto event did not start at the threshold');
    await finishCustomEvent({ guildId: ENGINE_GUILD, actorId: ALICE, connection: fake });
  });

  await okAsync('60-second scheduler gate, two-stage lobby, /event-config command and role gate denial work', async () => {
    const SCHED_GUILD = '920000000000000108';
    ensureGuild({ id: SCHED_GUILD, name: 'Scheduler Lobby Smoke' });
    upsertLink({ guildId: SCHED_GUILD, userId: ALICE, platform: 'xbox', gamertag: 'EventGunAlice' });
    upsertLink({ guildId: SCHED_GUILD, userId: BOB, platform: 'xbox', gamertag: 'EventGunBob' });
    upsertLink({ guildId: SCHED_GUILD, userId: CAROL, platform: 'xbox', gamertag: 'EventChatCarol' });

    const said = [];
    const fake = {
      connected: true,
      request: async (command) => {
        said.push(command);
        if (command === 'playerlist') return JSON.stringify([{ displayname: 'EventGunAlice' }, { displayname: 'EventGunBob' }]);
        return 'Command executed';
      },
    };
    const manager = {
      connectionFor: () => fake,
      onlinePlayers: () => ['EventGunAlice', 'EventGunBob'],
    };
    const sent = [];
    const channel = {
      isTextBased: () => true,
      send: async (payload) => {
        sent.push(payload);
        return { id: `eventmsg_${sent.length}`, react: async () => null };
      },
      messages: {
        fetch: async () => ({ edit: async (payload) => sent.push({ ...payload, edited: true }) }),
      },
    };
    const client = { channels: { fetch: async () => channel } };
    const embedText = (payload) => {
      const embed = payload?.embeds?.[0];
      return embed?.data?.description ?? embed?.description ?? '';
    };
    const componentsJson = (payload) =>
      JSON.stringify(payload?.components ?? [], (key, value) => (typeof value?.toJSON === 'function' ? value.toJSON() : value));

    const base = 1_800_000_000_000;
    saveCustomEventConfig(SCHED_GUILD, 'gun_game', {
      enabled: true,
      prize: 100,
      durationMinutes: 10,
      channelId: '1582454259285237760',
      center: { x: 50, y: 10, z: 50 },
      options: {
        requiresLobby: true,
        lobbyDurationSeconds: 120,
        minParticipants: 2,
        maxParticipants: 3,
        cancelRetryMinutes: 15,
        intervalMinutes: 60,
        minServerPlayers: 2,
        triggerMode: 'AND',
        surgeCooldownMinutes: 15,
        lastAutoRunAt: 0,
        quickChatJoin: 'Good Job',
        quickChatLeave: 'Nice',
        gunLadder: ['rock', 'rifle.ak'],
      },
    });
    saveCustomEventConfig(SCHED_GUILD, 'node_pyramid', {
      enabled: true,
      prize: 50,
      durationMinutes: 10,
      channelId: '1582454259285237760',
      center: { x: 10, y: 20, z: 30 },
      options: { requiresLobby: false, intervalMinutes: 0, minServerPlayers: 0, triggerMode: 'AND', lastAutoRunAt: 0 },
    });

    // Interval-only AND events still fire with zero players online.
    const intervalOnly = evaluateTriggerGate({
      options: { intervalMinutes: 60, minServerPlayers: 0, triggerMode: 'AND', lastAutoRunAt: base - 61 * 60_000 },
      onlineCount: 0,
      now: base,
    });
    if (!intervalOnly.due || intervalOnly.reason !== 'interval') {
      throw new Error(`interval-only AND gate did not fire: ${JSON.stringify(intervalOnly)}`);
    }

    // AND: needs both interval and player count; skip leaves last_run_timestamp untouched.
    let gunConfig = getCustomEventConfig(SCHED_GUILD, 'gun_game');
    const skippedAt = base - 10 * 60_000;
    saveCustomEventConfig(SCHED_GUILD, 'gun_game', { options: { lastAutoRunAt: skippedAt } });
    const scheduler = new EventScheduler({ client, rconManager: manager, now: () => base });
    await scheduler.tick({ client, rconManager: manager, now: base, onlineCount: 3, tickMaintenance: async () => 0 });
    if (activeCustomEvent(SCHED_GUILD)) throw new Error('AND fired before the interval elapsed');
    if (getCustomEventConfig(SCHED_GUILD, 'gun_game').options.lastAutoRunAt !== skippedAt) {
      throw new Error('last_run_timestamp changed while the trigger was skipped');
    }
    saveCustomEventConfig(SCHED_GUILD, 'gun_game', { options: { lastAutoRunAt: base - 61 * 60_000 } });
    await scheduler.tick({ client, rconManager: manager, now: base, onlineCount: 1, tickMaintenance: async () => 0 });
    if (activeCustomEvent(SCHED_GUILD)) throw new Error('AND fired below min_server_players');
    if (getCustomEventConfig(SCHED_GUILD, 'gun_game').options.lastAutoRunAt !== base - 61 * 60_000) {
      throw new Error('last_run_timestamp changed while waiting for players');
    }
    await scheduler.tick({ client, rconManager: manager, now: base, onlineCount: 3, tickMaintenance: async () => 0 });
    const lobby = activeCustomEvent(SCHED_GUILD);
    if (lobby?.status !== 'lobby_open' || lobby.event_type !== 'gun_game') {
      throw new Error(`AND did not open a lobby: ${JSON.stringify(lobby?.status)}`);
    }
    if (getCustomEventConfig(SCHED_GUILD, 'gun_game').options.lastAutoRunAt !== base) {
      throw new Error('last_run_timestamp did not update when the lobby opened');
    }
    if (!said.some((command) => command.startsWith('global.say ') && command.includes('Gun Game lobby is open'))) {
      throw new Error('lobby open message was not sent to global chat');
    }
    if (!sent.some((payload) => embedText(payload).includes('0/3 Joined — Min 2 Required'))) {
      throw new Error('lobby Discord card missing live counter');
    }
    if (!sent.some((payload) => componentsJson(payload).includes('Join Event'))) {
      throw new Error('lobby Discord card missing Join Event button');
    }
    if (lobbyStateFor(SCHED_GUILD, base) !== 'LOBBY_OPEN') throw new Error('lobby state is not LOBBY_OPEN');

    // Quick Chat join, duplicate guard and unlinked guard.
    const quickJoin = await handleEventChat({
      guildId: SCHED_GUILD,
      gamertag: 'EventGunAlice',
      message: 'Good Job',
      client,
      connection: fake,
    });
    if (!quickJoin?.joined || !quickJoin.lobby) throw new Error(`Quick Chat lobby join failed: ${JSON.stringify(quickJoin)}`);
    const duplicate = await handleEventChat({
      guildId: SCHED_GUILD,
      gamertag: 'EventGunAlice',
      message: 'Good Job',
      client,
      connection: fake,
    });
    if (!duplicate?.alreadyJoined || activeCustomEvent(SCHED_GUILD)?.participants.length !== 1) {
      throw new Error('duplicate Quick Chat join was not blocked');
    }
    const unlinked = await handleEventChat({
      guildId: SCHED_GUILD,
      gamertag: 'StrangerNotLinked',
      message: 'Good Job',
      client,
      connection: fake,
    });
    if (unlinked?.ignored !== 'no-link' || activeCustomEvent(SCHED_GUILD)?.participants.length !== 1) {
      throw new Error('unlinked Quick Chat join was not ignored');
    }

    // Discord button join from the card path.
    const bobJoin = await joinEventPlayer({
      guildId: SCHED_GUILD,
      type: 'gun_game',
      userId: BOB,
      client,
      connection: fake,
      source: 'discord',
      now: base + 1000,
    });
    if (!bobJoin.lobby || bobJoin.started || activeCustomEvent(SCHED_GUILD)?.participants.length !== 2) {
      throw new Error(`Discord lobby join failed: ${JSON.stringify(bobJoin)}`);
    }
    if (!sent.some((payload) => embedText(payload).includes('2/3 Joined — Min 2 Required'))) {
      throw new Error('lobby card counter did not update after joins');
    }

    // Timer expiry with enough players -> ACTIVE.
    const lobbyManager = new LobbyManager({ client, rconManager: manager, now: () => base + 121_000 });
    const timerTransitions = await lobbyManager.tick({ now: base + 121_000, client, connection: fake, rconManager: manager });
    if (timerTransitions[0]?.outcome !== 'started') throw new Error('lobby timer did not start the event');
    const active = activeCustomEvent(SCHED_GUILD);
    if (active?.status !== 'running' || active.event_type !== 'gun_game' || active.participants.length !== 2) {
      throw new Error(`lobby activation did not lock the roster: ${JSON.stringify(active?.status)}`);
    }
    const closedLobby = getCustomEvent(lobby.id);
    if (closedLobby.status !== 'ended' || closedLobby.state?.lobbyOutcome !== 'started') {
      throw new Error('lobby row did not record the started outcome');
    }
    if (lobbyStateFor(SCHED_GUILD, base + 121_000) !== 'ACTIVE') throw new Error('lobby state is not ACTIVE');
    if (getCustomEventConfig(SCHED_GUILD, 'gun_game').options.lastAutoRunAt !== base + 121_000) {
      throw new Error('last_run_timestamp did not update on activation');
    }
    await finishCustomEvent({ guildId: SCHED_GUILD, actorId: ALICE, connection: fake, client, now: base + 122_000 });

    // Timer expiry below min_participants -> CANCELLED + cancel_retry_minutes.
    saveCustomEventConfig(SCHED_GUILD, 'gun_game', {
      options: { minParticipants: 3, maxParticipants: 4, lobbyDurationSeconds: 30, cancelRetryMinutes: 15, lastAutoRunAt: 0 },
    });
    const cancelledOpen = await openEventLobby({
      guildId: SCHED_GUILD,
      type: 'gun_game',
      actorId: ALICE,
      client,
      connection: fake,
      now: base + 200_000,
    });
    await joinEventPlayer({
      guildId: SCHED_GUILD,
      type: 'gun_game',
      userId: ALICE,
      client,
      connection: fake,
      source: 'discord',
      now: base + 200_500,
    });
    const cancelTransitions = await lobbyManager.tick({ now: base + 230_001, client, connection: fake, rconManager: manager });
    const cancelled = cancelTransitions.find((entry) => entry.outcome === 'cancelled');
    if (!cancelled || cancelled.count !== 1 || cancelled.min !== 3) {
      throw new Error(`low-player lobby did not cancel: ${JSON.stringify(cancelTransitions)}`);
    }
    if (activeCustomEvent(SCHED_GUILD)) throw new Error('cancelled lobby left an active event');
    if (customEventParticipants(cancelledOpen.event.id).length !== 0) throw new Error('cancelled lobby did not clear participants');
    if (!said.some((command) => command.includes('Gun Game cancelled — not enough players joined (1/3)'))) {
      throw new Error('cancellation message was not broadcast to global chat');
    }
    if (!sent.some((payload) => embedText(payload).includes('cancelled — not enough players joined (1/3)'))) {
      throw new Error('cancellation message was not sent to Discord');
    }
    const cancelledConfig = getCustomEventConfig(SCHED_GUILD, 'gun_game');
    if (cancelledConfig.options.lastAutoRunAt !== base + 230_001 || cancelledConfig.options.lastRunCooldownMinutes !== 15) {
      throw new Error(`cancel retry timestamp is wrong: ${JSON.stringify(cancelledConfig.options)}`);
    }
    if (getCustomEvent(cancelledOpen.event.id).status !== 'cancelled') throw new Error('lobby row is not cancelled');
    if (lobbyStateFor(SCHED_GUILD, base + 230_001) === 'IDLE') throw new Error('lobby state skipped COOLDOWN');

    // The cancelled lobby retries after cancel_retry_minutes (15), not interval_minutes (60).
    const retryNow = base + 230_001;
    const retryScheduler = new EventScheduler({ client, rconManager: manager, now: () => retryNow });
    await retryScheduler.tick({
      client,
      rconManager: manager,
      now: retryNow + 10 * 60_000,
      onlineCount: 3,
      tickMaintenance: async () => 0,
    });
    if (activeCustomEvent(SCHED_GUILD)) throw new Error('cancelled lobby retried before cancel_retry_minutes');
    await retryScheduler.tick({
      client,
      rconManager: manager,
      now: retryNow + 16 * 60_000,
      onlineCount: 3,
      tickMaintenance: async () => 0,
    });
    if (activeCustomEvent(SCHED_GUILD)?.status !== 'lobby_open') {
      throw new Error('cancelled lobby did not retry after cancel_retry_minutes');
    }
    await cancelEventLobby({
      guildId: SCHED_GUILD,
      actorId: ALICE,
      client,
      connection: fake,
      now: retryNow + 17 * 60_000,
      reason: 'test_cleanup',
    });

    // Early start when max_participants is reached.
    saveCustomEventConfig(SCHED_GUILD, 'gun_game', {
      options: { minParticipants: 2, maxParticipants: 2, lobbyDurationSeconds: 60, lastAutoRunAt: 0 },
    });
    const earlyOpen = await openEventLobby({
      guildId: SCHED_GUILD,
      type: 'gun_game',
      actorId: ALICE,
      client,
      connection: fake,
      now: base + 300_000,
    });
    await joinEventPlayer({
      guildId: SCHED_GUILD,
      type: 'gun_game',
      userId: ALICE,
      client,
      connection: fake,
      source: 'discord',
      now: base + 300_100,
    });
    const earlyJoin = await joinEventPlayer({
      guildId: SCHED_GUILD,
      type: 'gun_game',
      userId: BOB,
      client,
      connection: fake,
      source: 'discord',
      now: base + 300_200,
    });
    if (!earlyJoin.started || activeCustomEvent(SCHED_GUILD)?.status !== 'running') {
      throw new Error(`max_participants did not start the lobby early: ${JSON.stringify(earlyJoin)}`);
    }
    if (getCustomEvent(earlyOpen.event.id).state?.lobbyActivationReason !== 'max_participants') {
      throw new Error('early start reason was not recorded');
    }
    await finishCustomEvent({ guildId: SCHED_GUILD, actorId: ALICE, connection: fake, client, now: base + 300_500 });

    // OR mode: player surge fires after surge_cooldown, then interval fires with 0 players.
    const orTime = base + 400_000;
    saveCustomEventConfig(SCHED_GUILD, 'node_pyramid', {
      options: {
        requiresLobby: false,
        intervalMinutes: 60,
        minServerPlayers: 2,
        triggerMode: 'OR',
        surgeCooldownMinutes: 15,
        lastAutoRunAt: orTime - 20 * 60_000,
      },
    });
    const orScheduler = new EventScheduler({ client, rconManager: manager, now: () => orTime });
    await orScheduler.tick({ client, rconManager: manager, now: orTime, onlineCount: 3, tickMaintenance: async () => 0 });
    if (activeCustomEvent(SCHED_GUILD)?.event_type !== 'node_pyramid') {
      throw new Error('OR mode did not fire on the player surge');
    }
    await finishCustomEvent({ guildId: SCHED_GUILD, actorId: ALICE, connection: fake, client, now: orTime + 1000 });
    saveCustomEventConfig(SCHED_GUILD, 'node_pyramid', {
      options: { lastAutoRunAt: orTime - 5 * 60_000 },
    });
    await orScheduler.tick({ client, rconManager: manager, now: orTime, onlineCount: 5, tickMaintenance: async () => 0 });
    if (activeCustomEvent(SCHED_GUILD)) throw new Error('OR mode ignored the surge cooldown guard');
    saveCustomEventConfig(SCHED_GUILD, 'node_pyramid', {
      options: { lastAutoRunAt: orTime - 61 * 60_000 },
    });
    await orScheduler.tick({ client, rconManager: manager, now: orTime, onlineCount: 0, tickMaintenance: async () => 0 });
    if (activeCustomEvent(SCHED_GUILD)?.event_type !== 'node_pyramid') {
      throw new Error('OR mode did not fire when the interval elapsed');
    }
    await finishCustomEvent({ guildId: SCHED_GUILD, actorId: ALICE, connection: fake, client, now: orTime + 2000 });

    // Admin /event-config live update command.
    const eventConfigCommand = registry.commands.get('event-config');
    if (!eventConfigCommand) throw new Error('/event-config command is not registered');
    saveCustomEventConfig(SCHED_GUILD, 'node_pyramid', { enabled: false });
    const values = {
      event: 'node_pyramid',
      enabled: true,
      interval_minutes: 15,
      min_server_players: 4,
      trigger_mode: 'OR',
      lobby_duration_seconds: 90,
      min_participants: 3,
      max_participants: 8,
      surge_cooldown_minutes: 10,
      cancel_retry_minutes: 20,
    };
    let replyPayload = null;
    await eventConfigCommand.execute({
      guildId: SCHED_GUILD,
      userId: ALICE,
      option: (name) => values[name],
      reply: async (payload) => {
        replyPayload = payload;
      },
    });
    const liveConfig = getCustomEventConfig(SCHED_GUILD, 'node_pyramid');
    const live = liveConfig.options;
    if (
      liveConfig.enabled !== true ||
      live.intervalMinutes !== 15 ||
      live.minServerPlayers !== 4 ||
      live.triggerMode !== 'OR' ||
      live.lobbyDurationSeconds !== 90 ||
      live.minParticipants !== 3 ||
      live.maxParticipants !== 8 ||
      live.surgeCooldownMinutes !== 10 ||
      live.cancelRetryMinutes !== 20
    ) {
      throw new Error(`/event-config did not save live settings: ${JSON.stringify(live)}`);
    }
    if (!replyPayload || !JSON.stringify(replyPayload.embeds?.[0]?.data ?? replyPayload.embeds?.[0]).includes('No restart is needed')) {
      throw new Error('/event-config reply missing saved summary');
    }
    let importReply = null;
    await eventConfigCommand.execute({
      guildId: SCHED_GUILD,
      userId: ALICE,
      option: (name) =>
        name === 'event'
          ? 'node_pyramid'
          : name === 'config'
            ? 'node_pyramid:\n  enabled: true\n  prize: 90\n  interval_minutes: 33\n  min_server_players: 2\n'
            : null,
      reply: async (payload) => {
        importReply = payload;
      },
    });
    const importedConfig = getCustomEventConfig(SCHED_GUILD, 'node_pyramid');
    if (
      importedConfig.prize !== 90 ||
      importedConfig.options.intervalMinutes !== 33 ||
      importedConfig.options.minServerPlayers !== 2 ||
      !JSON.stringify(importReply?.embeds?.[0]?.data ?? importReply?.embeds?.[0]).includes('Event config imported')
    ) {
      throw new Error(`/event-config YAML import failed: ${JSON.stringify(importedConfig)}`);
    }

    // Role gate denial shows the real required roles and a fix hint; staff bypass works.
    const ROLE_ID = '333333333333333333';
    const gateSettings = { access: { featureRoles: { events: [ROLE_ID] } } };
    const failMember = { roles: { cache: new Map() } };
    let denied = null;
    try {
      assertFeatureRole({ settings: gateSettings, key: 'events', member: failMember, grants: new Set(['player']) });
    } catch (error) {
      denied = error;
    }
    if (!(denied instanceof PermissionError)) throw new Error('role gate did not throw PermissionError');
    const text = userMessageFor(denied);
    if (!text.includes(`<@&${ROLE_ID}>`) || !text.includes('Ask an admin') || text.includes('Required access: **role gate**')) {
      throw new Error(`role gate denial message is wrong: ${text}`);
    }
    if (denied.message !== text || !roleGateError('events', [ROLE_ID]).message.includes('Server events')) {
      throw new Error('role gate error message fields are out of sync');
    }
    assertFeatureRole({ settings: gateSettings, key: 'events', member: failMember, grants: new Set(['admin']) });
    assertFeatureRole({
      settings: gateSettings,
      key: 'events',
      member: { roles: { cache: new Map([[ROLE_ID, {}]]) } },
      grants: new Set(['player']),
    });
  });

  await okAsync('shrinking ring, modifiers, hot zone, treasure, rally and wipe eve events work and restore safely', async () => {
    const NEW_GUILD = '920000000000000120';
    ensureGuild({ id: NEW_GUILD, name: 'New Events Smoke' });
    upsertLink({ guildId: NEW_GUILD, userId: ALICE, platform: 'xbox', gamertag: 'EventSmokePlayer' });
    upsertLink({ guildId: NEW_GUILD, userId: BOB, platform: 'xbox', gamertag: 'EventSmokeBob' });
    const required = ['shrinking_ring', 'timed_modifiers', 'hot_zone', 'treasure_hunt', 'vehicle_rally', 'wipe_eve'];
    if (required.some((type) => !CUSTOM_EVENT_TYPES.includes(type) || !eventDef(type))) {
      throw new Error('new event types are missing from the catalogue');
    }
    if (parseWipeTimetable('10:event_airdrop, 5:event_cargoheli, 1:event_cargoship, bad').length !== 3) {
      throw new Error('wipe timetable parser is wrong');
    }
    if (!parseModifierList('rock collection 2').ok || parseModifierList('rock collection 2').modifiers[0].scale !== 2) {
      throw new Error('modifier list parser did not read a valid modifier');
    }
    if (parseModifierList('unreadable console noise').ok) throw new Error('modifier parser accepted unreadable output');
    const zoneCommands = buildEventZoneCommands({
      type: 'shrinking_ring',
      eventId: 'cevent_ring',
      point: { x: 1, y: 2, z: 3 },
      radius: 20,
      radiationDamage: 10,
    });
    if (!zoneCommands.zoneName || !zoneCommands.commands[0].startsWith('zones.createcustomzone "Astro Ring')) {
      throw new Error('event zone command builder is wrong');
    }

    const commands = [];
    let printPos = '(100, 20, 100)';
    let modifierList = 'rock collection 2';
    const fake = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command === 'playerlist') return JSON.stringify([{ displayname: 'EventSmokePlayer' }, { displayname: 'EventSmokeBob' }]);
        if (command.startsWith('server.printpos')) return printPos;
        if (command.startsWith('entity.spawn ')) return 'server spawned minicopter.entity[9001] at (0, 0, 0)';
        if (command === 'modifiers.listallmodifiers') return modifierList;
        if (command.startsWith('say ') || command.startsWith('global.say ')) return '';
        return 'Command executed';
      },
      send: async (command) => {
        commands.push(command);
      },
    };

    // Shrinking Radiation Ring: create zone, shrink on tick, delete on finish.
    saveCustomEventConfig(NEW_GUILD, 'shrinking_ring', {
      enabled: true,
      prize: 200,
      durationMinutes: 15,
      radius: 30,
      center: { x: 100, y: 20, z: 100 },
      options: { minRadius: 5, shrinkStep: 5, shrinkIntervalMinutes: 2, radiationDamage: 15, quickChatJoin: 'Ring Join', quickChatLeave: 'Ring Leave' },
    });
    await startCustomEvent({ guildId: NEW_GUILD, type: 'shrinking_ring', actorId: ALICE, connection: fake, now: 1000 });
    if (!commands.some((c) => c.startsWith('zones.createcustomzone "Astro Ring'))) throw new Error('shrinking ring zone was not created');
    await tickCustomEvents({ rconManager: { connectionFor: () => fake }, now: 1000 + 2 * 60_000 + 1000 });
    if (!commands.some((c) => c.includes('size 25'))) throw new Error('shrinking ring did not shrink the zone');
    const ringActive = activeCustomEvent(NEW_GUILD, 'shrinking_ring');
    if (ringActive?.state?.radius !== 25) throw new Error(`shrinking ring radius is wrong: ${ringActive?.state?.radius}`);
    await finishCustomEvent({ guildId: NEW_GUILD, type: 'shrinking_ring', actorId: ALICE, connection: fake, now: 2000 });
    if (!commands.some((c) => c.startsWith('zones.deletecustomzone "Astro Ring'))) throw new Error('shrinking ring zone was not deleted');

    // Timed modifiers: snapshot, apply, restore on finish; block unreadable snapshot.
    saveCustomEventConfig(NEW_GUILD, 'timed_modifiers', {
      enabled: true,
      durationMinutes: 10,
      options: { modifierPreset: 'custom', customModifiers: [{ item: 'scrap', modifier: 'loot', scale: 3 }], quickChatJoin: 'Mod Join', quickChatLeave: 'Mod Leave' },
    });
    modifierList = 'unreadable console noise';
    let snapshotBlocked = '';
    try {
      await startCustomEvent({ guildId: NEW_GUILD, type: 'timed_modifiers', actorId: ALICE, connection: fake });
    } catch (error) {
      snapshotBlocked = error.message;
    }
    if (!/Could not read existing server modifiers/.test(snapshotBlocked) || activeCustomEvent(NEW_GUILD, 'timed_modifiers')) {
      throw new Error(`unreadable modifier snapshot was not blocked: ${snapshotBlocked}`);
    }
    modifierList = 'rock collection 2';
    await startCustomEvent({ guildId: NEW_GUILD, type: 'timed_modifiers', actorId: ALICE, connection: fake, now: 3000 });
    if (!commands.some((c) => c === 'modifiers.setmodifier "scrap" loot "3"')) throw new Error('timed modifier was not applied');
    await finishCustomEvent({ guildId: NEW_GUILD, type: 'timed_modifiers', actorId: ALICE, connection: fake, now: 4000 });
    if (
      !commands.some((c) => c === 'modifiers.clearmodifiers') ||
      !commands.some((c) => c === 'modifiers.setmodifier "rock" collection "2"')
    ) {
      throw new Error('existing modifiers were not restored on finish');
    }

    // Rotating Hot Zone: zone created, kill scores and pays, tick rotates, finish pays winner.
    saveCustomEventConfig(NEW_GUILD, 'hot_zone', {
      enabled: true,
      prize: 500,
      durationMinutes: 30,
      radius: 20,
      center: { x: 100, y: 20, z: 100 },
      options: { rotateMinutes: 5, rewardPerKill: 75, hotZones: [{ x: 100, y: 20, z: 100 }, { x: 200, y: 20, z: 200 }], quickChatJoin: 'Hot Join', quickChatLeave: 'Hot Leave' },
    });
    joinCustomEvent({ guildId: NEW_GUILD, type: 'hot_zone', userId: ALICE });
    await startCustomEvent({ guildId: NEW_GUILD, type: 'hot_zone', actorId: ALICE, connection: fake, now: 10_000 });
    const hotBefore = balances(NEW_GUILD, ALICE).wallet;
    const hotKill = await handleEventKill({
      guildId: NEW_GUILD,
      event: { npc: false, weapon: 'AK-47', coordinates: { x: 100, y: 20, z: 100 }, killer: { name: 'EventSmokePlayer' }, victim: { name: 'EventSmokeBob' } },
      killer: { userId: ALICE, gamertag: 'EventSmokePlayer' },
      victim: { userId: BOB, gamertag: 'EventSmokeBob' },
      connection: fake,
      now: 11_000,
    });
    if (hotKill?.action !== 'hot_zone_kill' || hotKill.reward !== 75 || balances(NEW_GUILD, ALICE).wallet !== hotBefore + 75) {
      throw new Error(`Hot Zone kill was not scored or paid: ${JSON.stringify(hotKill)}`);
    }
    const noCoordsBefore = balances(NEW_GUILD, ALICE).wallet;
    const noCoordsKill = await handleEventKill({
      guildId: NEW_GUILD,
      event: { npc: false, weapon: 'AK-47', coordinates: null, killer: { name: 'EventSmokePlayer' }, victim: { name: 'EventSmokeBob' } },
      killer: { userId: ALICE, gamertag: 'EventSmokePlayer' },
      victim: { userId: BOB, gamertag: 'EventSmokeBob' },
      connection: fake,
      now: 11_500,
    });
    if (noCoordsKill?.action === 'hot_zone_kill' || balances(NEW_GUILD, ALICE).wallet !== noCoordsBefore) {
      throw new Error(`Hot Zone paid a kill without coordinates: ${JSON.stringify(noCoordsKill)}`);
    }
    await tickCustomEvents({ rconManager: { connectionFor: () => fake }, now: 10_000 + 5 * 60_000 + 1000 });
    if (!commands.some((c) => c.includes('position (200,20,200)'))) throw new Error('Hot Zone did not rotate');
    const hotActive = activeCustomEvent(NEW_GUILD, 'hot_zone');
    const hotPrizeBefore = balances(NEW_GUILD, ALICE).wallet;
    await finishCustomEvent({ guildId: NEW_GUILD, type: 'hot_zone', actorId: ALICE, connection: fake, now: 20_000 });
    if (hotActive?.participants?.length !== 1) throw new Error('Hot Zone participant missing');
    if (balances(NEW_GUILD, ALICE).wallet !== hotPrizeBefore + 500) throw new Error('Hot Zone top scorer was not paid');

    // Treasure Hunt: hidden crate spawn, claim checks position and pays.
    saveCustomEventConfig(NEW_GUILD, 'treasure_hunt', {
      enabled: true,
      prize: 350,
      durationMinutes: 20,
      radius: 15,
      center: { x: 300, y: 30, z: 300 },
      options: { crateShortname: 'codelockedhackablecrate', hintMinutes: 1, treasurePoints: [{ x: 320, y: 30, z: 320 }], quickChatJoin: 'Tre Join', quickChatLeave: 'Tre Leave' },
    });
    joinCustomEvent({ guildId: NEW_GUILD, type: 'treasure_hunt', userId: ALICE });
    await startCustomEvent({ guildId: NEW_GUILD, type: 'treasure_hunt', actorId: ALICE, connection: fake, now: 30_000 });
    const treasureActive = activeCustomEvent(NEW_GUILD, 'treasure_hunt');
    if (!treasureActive?.state?.treasurePoint || treasureActive.state.treasurePoint.x !== 320) {
      throw new Error(`treasure point was not selected: ${JSON.stringify(treasureActive?.state)}`);
    }
    if (!commands.some((c) => c.startsWith('entity.spawn codelockedhackablecrate 320,31,320'))) {
      throw new Error('treasure crate was not spawned at the hidden point');
    }
    printPos = '(322, 30, 321)';
    const treBefore = balances(NEW_GUILD, ALICE).wallet;
    const claimed = await claimTreasureEvent({ guildId: NEW_GUILD, userId: ALICE, connection: fake, now: 31_000 });
    if (!claimed.claimed || claimed.paid !== 350 || balances(NEW_GUILD, ALICE).wallet !== treBefore + 350) {
      throw new Error(`treasure claim payout is wrong: ${JSON.stringify(claimed)}`);
    }

    // Vehicle Rally: spawns a vehicle per player and finishes with fastest time.
    saveCustomEventConfig(NEW_GUILD, 'vehicle_rally', {
      enabled: true,
      prize: 450,
      durationMinutes: 20,
      radius: 12,
      start: { x: 400, y: 20, z: 400 },
      finish: { x: 500, y: 20, z: 500 },
      options: { vehicleShortname: 'minicopter.entity', quickChatJoin: 'Rally Join', quickChatLeave: 'Rally Leave' },
    });
    joinCustomEvent({ guildId: NEW_GUILD, type: 'vehicle_rally', userId: ALICE });
    await startCustomEvent({ guildId: NEW_GUILD, type: 'vehicle_rally', actorId: ALICE, connection: fake, now: 40_000 });
    if (!commands.some((c) => c.startsWith('entity.spawn minicopter.entity '))) throw new Error('rally vehicle was not spawned');
    printPos = '(501, 20, 500)';
    const rallyBefore = balances(NEW_GUILD, ALICE).wallet;
    const rallyDone = await advanceRallyCheckpoint({ guildId: NEW_GUILD, userId: ALICE, connection: fake, now: 55_000 });
    if (!rallyDone.finished || !rallyDone.eventEnded || rallyDone.paid !== 450 || balances(NEW_GUILD, ALICE).wallet !== rallyBefore + 450) {
      throw new Error(`rally checkpoint finish is wrong: ${JSON.stringify(rallyDone)}`);
    }
    if (activeCustomEvent(NEW_GUILD, 'vehicle_rally')) throw new Error('rally did not end after the last player finished');

    // Wipe Eve Director: timetable triggers events, modifier restore, countdown.
    saveCustomEventConfig(NEW_GUILD, 'wipe_eve', {
      enabled: true,
      durationMinutes: 20,
      options: { timetable: '10:event_airdrop,5:event_cargoheli,1:event_cargoship', warningMinutes: 5, modifierPreset: 'hqm_fever', quickChatJoin: 'Wipe Join', quickChatLeave: 'Wipe Leave' },
    });
    modifierList = 'rock collection 2';
    joinCustomEvent({ guildId: NEW_GUILD, type: 'wipe_eve', userId: ALICE });
    await startCustomEvent({ guildId: NEW_GUILD, type: 'wipe_eve', actorId: ALICE, connection: fake, now: 60_000 });
    if (!commands.some((c) => c === 'modifiers.setmodifier "metal.refined" gather "2"')) {
      throw new Error('wipe eve modifier was not applied');
    }
    await tickCustomEvents({ rconManager: { connectionFor: () => fake }, now: 60_000 + 11 * 60_000 });
    if (!commands.some((c) => c === 'events.triggerevent "event_airdrop"')) throw new Error('wipe eve did not trigger the air drop');
    await tickCustomEvents({ rconManager: { connectionFor: () => fake }, now: 60_000 + 16 * 60_000 });
    if (!commands.some((c) => c === 'events.triggerevent "event_cargoheli"')) throw new Error('wipe eve did not trigger the cargo heli');
    await finishCustomEvent({ guildId: NEW_GUILD, type: 'wipe_eve', actorId: ALICE, connection: fake, now: 200_000 });
    if (!commands.some((c) => c === 'modifiers.clearmodifiers')) throw new Error('wipe eve did not restore modifiers');

    // Panel buttons and settings fields for the new events.
    const panelCtx = {
      guildId: NEW_GUILD,
      userId: ALICE,
      guild: { name: 'New Events Smoke', ownerId: ALICE, channels: {} },
      guildConfig: getGuildSettings(NEW_GUILD),
      grants: new Set(['admin']),
    };
    for (const type of required) {
      const view = await eventsConfigPanel.render({ ctx: panelCtx, params: { event: type } });
      const labels = view.components.flatMap((r) => r.toJSON().components ?? []).map((part) => part.label ?? '');
      if (!labels.includes('Game settings')) throw new Error(`${type} settings button is missing: ${labels.join(', ')}`);
      const settingsCtx = {
        ...panelCtx,
        args: ['settings', type],
        isModal: true,
        option: () => '',
        panel: () => null,
      };
      let opened = null;
      const modalComp = eventsConfigComponent;
      await modalComp.execute({ ...settingsCtx, isModal: false, modal: (m) => { opened = m; return m; } });
      if (!opened) throw new Error(`${type} settings modal did not open`);
    }
    const hotPanel = await eventsConfigPanel.render({ ctx: panelCtx, params: { event: 'hot_zone' } });
    const hotLabels = hotPanel.components.flatMap((r) => r.toJSON().components ?? []).map((part) => part.label ?? '');
    if (!hotLabels.includes('Add Hot Zone POS')) throw new Error('Hot Zone extra point button is missing');
  });

  ok('custom event panel and commands are registered', Boolean(registry.commands.get('events')) && Boolean(registry.commands.get('event-config')) && Boolean(registry.panels.get('events')) && !registry.commands.get('the-booth'));
}

function maximizeEventConfig(guildId, type, patch) {
  ensureGuild({ id: guildId, name: 'Events Smoke' });
  saveCustomEventConfig(guildId, type, { enabled: true, ...patch });
}
