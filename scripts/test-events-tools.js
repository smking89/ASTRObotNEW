import { ensureGuild, getGuildSettings, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { getKitClaim, recordKitClaim } from '../src/db/repositories/kit-claims.js';
import { clearCooldown, getCooldown, setCooldown } from '../src/db/repositories/unified-actions.js';
import { activeTheBoothRound } from '../src/services/the-booth-service.js';
import {
  CUSTOM_EVENT_TYPES,
  activeCustomEvent,
  addNodeHousePoint,
  buildNodeHouseCommands,
  buildNodePyramidCommands,
  createEventZone,
  customEventProblems,
  eventDef,
  finishBridgeEvent,
  finishCustomEvent,
  getCustomEventConfig,
  handleEventChat,
  handleEventKill,
  joinCustomEvent,
  leaveCustomEvent,
  listEventSignups,
  saveCustomEventConfig,
  saveEventPoint,
  startCustomEvent,
  tickCustomEvents,
} from '../src/services/custom-event-service.js';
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

    // Nested YAML/JSON aliases normalize to flat fields, and a later flat edit wins.
    const YAML_GUILD = '920000000000000107';
    ensureGuild({ id: YAML_GUILD, name: 'Event YAML Smoke' });
    saveCustomEventConfig(YAML_GUILD, 'node_houses', { options: { messages: { join: 'NestedJoin {player}' }, triggers: { minPlayers: 3 } } });
    const nested = getCustomEventConfig(YAML_GUILD, 'node_houses');
    if (nested.options.joinMessage !== 'NestedJoin {player}' || nested.options.minPlayers !== 3) {
      throw new Error('nested event option aliases did not normalize');
    }
    saveCustomEventConfig(YAML_GUILD, 'node_houses', { options: { joinMessage: 'FlatJoin {player}' } });
    const flattened = getCustomEventConfig(YAML_GUILD, 'node_houses');
    if (flattened.options.joinMessage !== 'FlatJoin {player}' || flattened.options.messages !== undefined) {
      throw new Error('flat event edit was overridden by a stale nested alias');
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
      options: { quickChatJoin: "Let's go!", quickChatLeave: 'No', globalChatJoin: true, repeatMinutes: 0, minPlayers: 0 },
    });
    await startCustomEvent({ guildId: ENGINE_GUILD, type: 'node_pyramid', actorId: ALICE, connection: fake });
    const chatJoin = await handleEventChat({
      guildId: ENGINE_GUILD,
      gamertag: 'EventChatCarol',
      message: "Let's go!",
      connection: fake,
    });
    if (chatJoin?.action !== 'join' || !chatJoin.joined) throw new Error(`Quick Chat join failed: ${JSON.stringify(chatJoin)}`);
    if (activeCustomEvent(ENGINE_GUILD)?.participants.length !== 1) throw new Error('Quick Chat join did not add participant');
    const chatLeave = await handleEventChat({
      guildId: ENGINE_GUILD,
      gamertag: 'EventChatCarol',
      message: 'No',
      connection: fake,
    });
    if (chatLeave?.action !== 'leave' || !chatLeave.removed) throw new Error(`Quick Chat leave failed: ${JSON.stringify(chatLeave)}`);
    if (activeCustomEvent(ENGINE_GUILD)?.participants.length !== 0) throw new Error('Quick Chat leave did not remove participant');
    await finishCustomEvent({ guildId: ENGINE_GUILD, actorId: ALICE, connection: fake });

    // Auto-start by player threshold and interval.
    saveCustomEventConfig(ENGINE_GUILD, 'node_pyramid', {
      options: { repeatMinutes: 5, minPlayers: 2, lastAutoRunAt: 0 },
    });
    await tickCustomEvents({ now: Date.now(), rconManager: manager, onlineCount: 1, client: null });
    if (activeCustomEvent(ENGINE_GUILD)) throw new Error('event started below the player threshold');
    await tickCustomEvents({ now: Date.now(), rconManager: manager, onlineCount: 2, client: null });
    if (activeCustomEvent(ENGINE_GUILD)?.event_type !== 'node_pyramid') throw new Error('auto event did not start at the threshold');
    await finishCustomEvent({ guildId: ENGINE_GUILD, actorId: ALICE, connection: fake });
  });

  ok('custom event panel and commands are registered', Boolean(registry.commands.get('events')) && Boolean(registry.panels.get('events')) && !registry.commands.get('the-booth'));
}

function maximizeEventConfig(guildId, type, patch) {
  ensureGuild({ id: guildId, name: 'Events Smoke' });
  saveCustomEventConfig(guildId, type, { enabled: true, ...patch });
}
