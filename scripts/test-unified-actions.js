import { PermissionFlagsBits } from 'discord.js';
import { getDb } from '../src/db/index.js';
import { ensureGuild, getGuildSettings, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { createTeam, addMember } from '../src/db/repositories/teams.js';
import { getHome, listHomes, saveHome } from '../src/db/repositories/homes.js';
import {
  createSummonRequest,
  getSummonRequest,
  listPendingSummonRequests,
  setCombatLock,
} from '../src/db/repositories/unified-actions.js';
import { homeSlotLimit, saveHomeHere } from '../src/services/tp-service.js';
import {
  createTeamSummonRequest,
  executeDialARide,
  executeTeleport,
} from '../src/services/action-engine.js';
import { DIAL_A_RIDE_VEHICLES, normalizeDialARideConfig } from '../src/config/dial-a-ride.js';
import { homeView } from '../src/ui/tp-views.js';
import { runtime } from '../src/core/runtime.js';
import playerPanel from '../src/panels/player-actions.js';
import playerPanelComponent from '../src/components/player-panel.js';
import summonsPanel from '../src/panels/summons.js';
import summonsComponent from '../src/components/summons.js';
import vehicleSettingsPanel from '../src/panels/vehicle-settings.js';
import vehicleSettingsComponent from '../src/components/vehicle-settings.js';
import tpComponent from '../src/components/tp.js';
import { ensureStatsChannelReadOnly, isStatsChannel } from '../src/services/stats-channels.js';

/**
 * Smoke coverage for home slots, teleport warmup, pending summon buttons and
 * Dial-A-Ride fuel/rocket controls. Called from scripts/smoke.js.
 */
export async function testUnifiedActions({ ok, okAsync, makeCtx, payloadLimitIssues, registry }) {
  const HOME_GUILD = '910000000000000101';
  const WARM_GUILD = '910000000000000102';
  const SUMMON_GUILD = '910000000000000103';
  const RIDE_GUILD = '910000000000000104';

  const HOME_USER = '210000000000000101';
  const WARM_USER = '210000000000000102';
  const WARM_LOCK_USER = '210000000000000103';
  const SUMMON_LEAD = '210000000000000104';
  const SUMMON_MATE = '210000000000000105';
  const RIDE_USER = '210000000000000106';
  const WARM_EXTRA_USER = '210000000000000107';
  const WARM_MOVE_USER = '210000000000000108';

  await okAsync('home slots add role bonuses, enforce limits and apply the +0.75 Y offset', async () => {
    ensureGuild({ id: HOME_GUILD, name: 'Home Slots Smoke' });
    upsertLink({ guildId: HOME_GUILD, userId: HOME_USER, platform: 'xbox', gamertag: 'SlotSmokePlayer' });
    patchGuildSetting(HOME_GUILD, 'teleports.maxHomeSlots', 2, { actorId: HOME_USER });
    patchGuildSetting(HOME_GUILD, 'teleports.cooldownSeconds', 0, { actorId: HOME_USER });
    patchGuildSetting(
      HOME_GUILD,
      'teleports.homeSlotsByRole',
      [
        { roleId: 'role-a', slots: 2 },
        { roleId: 'role-b', slots: 1 },
        { roleId: 'role-c', slots: 5 },
      ],
      { actorId: HOME_USER },
    );
    const member = { id: HOME_USER, roles: { cache: new Map([['role-a', {}], ['role-b', {}]]) } };
    const settings = getGuildSettings(HOME_GUILD);
    if (homeSlotLimit(settings, member) !== 5) throw new Error(`slot limit ${homeSlotLimit(settings, member)}`);
    if (homeSlotLimit(settings, { roles: { cache: new Map() } }) !== 2) throw new Error('base slots changed');

    const commands = [];
    const conn = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command.startsWith('server.printpos')) return '(10.5, 20, 30.25)';
        return '';
      },
    };
    const saved = await saveHomeHere({ guildId: HOME_GUILD, userId: HOME_USER, connection: conn, slot: 2, member });
    if (saved.position.y !== 20.75 || getHome(HOME_GUILD, HOME_USER, 2)?.x !== 10.5) {
      throw new Error(`slot 2 save failed: ${JSON.stringify(saved)}`);
    }
    if (listHomes(HOME_GUILD, HOME_USER).length !== 1) throw new Error('saved home count is not 1');

    let rejected = '';
    try {
      await saveHomeHere({ guildId: HOME_GUILD, userId: HOME_USER, connection: conn, slot: 6, member });
    } catch (error) {
      rejected = error.message;
    }
    if (!/allows 5 home slots/.test(rejected)) throw new Error(`slot 6 was not rejected: ${rejected}`);

    const tooHigh = await executeTeleport({
      guildId: HOME_GUILD,
      userId: HOME_USER,
      action: 'home',
      slot: 6,
      connection: conn,
      member,
      now: 5000,
    });
    if (tooHigh.ok || tooHigh.reason !== 'slot-limit') throw new Error(`slot limit teleport: ${JSON.stringify(tooHigh)}`);
    const noHome = await executeTeleport({
      guildId: HOME_GUILD,
      userId: HOME_USER,
      action: 'home',
      slot: 3,
      connection: conn,
      member,
      now: 5000,
    });
    if (noHome.ok || noHome.reason !== 'no-home') throw new Error(`empty slot 3: ${JSON.stringify(noHome)}`);
    const movedDefault = await executeTeleport({
      guildId: HOME_GUILD,
      userId: HOME_USER,
      action: 'home',
      connection: conn,
      member,
      now: 5000,
    });
    if (!movedDefault.ok) throw new Error(`default home teleport failed: ${JSON.stringify(movedDefault)}`);
    const moved = await executeTeleport({
      guildId: HOME_GUILD,
      userId: HOME_USER,
      action: 'home',
      slot: 2,
      connection: conn,
      member,
      now: 5000,
    });
    if (!moved.ok || !commands.some((command) => command.includes('global.teleportpos (10.5,20.75,30.25) "SlotSmokePlayer"'))) {
      throw new Error(`slot 2 teleport failed: ${JSON.stringify(moved)}`);
    }

    const view = homeView({ home: getHome(HOME_GUILD, HOME_USER, 2), homes: listHomes(HOME_GUILD, HOME_USER), slot: 2, slotLimit: 5 });
    const labels = view.components.flatMap((actionRow) => actionRow.toJSON().components).map((component) => component.label);
    if (!labels.includes('Home Slot 2/5')) throw new Error(`home view labels: ${labels.join(', ')}`);

    const homeCommand = registry.commands.get('tp')?.subcommands?.get('home');
    if (!homeCommand) throw new Error('/tp home is not registered');
    const replies = [];
    const cmdCtx = makeCtx();
    cmdCtx.guildId = HOME_GUILD;
    cmdCtx.userId = HOME_USER;
    cmdCtx.member = member;
    cmdCtx.option = (name) => (name === 'slot' ? 2 : null);
    cmdCtx.defer = async () => {
      cmdCtx.deferred = true;
    };
    cmdCtx.reply = async (payload) => replies.push(payload);
    await homeCommand.execute(cmdCtx);
    const description = replies[0]?.embeds?.[0]?.data?.description ?? '';
    if (!description.includes('slot **2/5**') || !description.includes('(10.5, 20.75, 30.25)')) {
      throw new Error(`/tp home slot view: ${description}`);
    }
  });

  await okAsync('/tp home buttons and player-panel home save/go handle deferred updates', async () => {
    const member = { id: HOME_USER, roles: { cache: new Map([['role-a', {}], ['role-b', {}]]) } };
    const conn = {
      connected: true,
      request: async (command) => {
        if (command.startsWith('server.printpos')) return '(12, 22, 32)';
        return '';
      },
    };
    const previousRcon = runtime.rconManager;
    runtime.rconManager = { connectionFor: (guildId) => (String(guildId) === HOME_GUILD ? conn : null) };
    try {
      const baseCtx = () => {
        const ctx = makeCtx();
        ctx.guildId = HOME_GUILD;
        ctx.userId = HOME_USER;
        ctx.member = member;
        ctx.isComponent = true;
        ctx.values = [];
        ctx.deferUpdate = async () => {
          ctx.deferred = true;
        };
        return ctx;
      };

      const saveCtx = baseCtx();
      saveCtx.args = ['home-save', '2'];
      const tpEdits = [];
      saveCtx.edit = async (payload) => tpEdits.push(payload);
      saveCtx.update = saveCtx.edit;
      saveCtx.reply = saveCtx.edit;
      await tpComponent.execute(saveCtx);
      const saveDesc = tpEdits[0]?.embeds?.[0]?.toJSON?.().description ?? tpEdits[0]?.embeds?.[0]?.data?.description ?? '';
      if (!saveCtx.deferred || !saveDesc.includes('Home slot 2 saved') || !saveDesc.includes('+0.75 Y offset')) {
        throw new Error(`/tp home-save button: ${saveDesc}`);
      }

      const goCtx = baseCtx();
      goCtx.args = ['home-go', '2'];
      const goEdits = [];
      goCtx.edit = async (payload) => goEdits.push(payload);
      goCtx.update = goCtx.edit;
      goCtx.reply = goCtx.edit;
      await tpComponent.execute(goCtx);
      const goDesc = goEdits[0]?.embeds?.[0]?.toJSON?.().description ?? goEdits[0]?.embeds?.[0]?.data?.description ?? '';
      if (!goCtx.deferred || !goDesc.includes('Teleported **SlotSmokePlayer** to home slot 2')) {
        throw new Error(`/tp home-go button: ${goDesc}`);
      }

      const panelSaveCtx = baseCtx();
      panelSaveCtx.args = ['home-save', '2'];
      await playerPanelComponent.execute(panelSaveCtx);
      const panelSave = panelSaveCtx.panelCalls[0]?.params?.notice ?? '';
      if (!panelSaveCtx.deferred || !panelSave.includes('Home slot 2 saved')) {
        throw new Error(`player-panel home-save: ${panelSave}`);
      }

      const panelGoCtx = baseCtx();
      panelGoCtx.args = ['home-go', '2'];
      await playerPanelComponent.execute(panelGoCtx);
      const panelGo = panelGoCtx.panelCalls[0]?.params?.notice ?? '';
      if (!panelGoCtx.deferred || !panelGo.includes('Teleported **SlotSmokePlayer** home.')) {
        throw new Error(`player-panel home-go: ${panelGo}`);
      }
    } finally {
      runtime.rconManager = previousRcon;
    }
  });

  await okAsync('teleport warmup waits before moving and cancels when Combat Lock starts', async () => {
    ensureGuild({ id: WARM_GUILD, name: 'Warmup Smoke' });
    upsertLink({ guildId: WARM_GUILD, userId: WARM_USER, platform: 'xbox', gamertag: 'WarmSmokePlayer' });
    upsertLink({ guildId: WARM_GUILD, userId: WARM_LOCK_USER, platform: 'xbox', gamertag: 'LockSmokePlayer' });
    upsertLink({ guildId: WARM_GUILD, userId: WARM_EXTRA_USER, platform: 'xbox', gamertag: 'ExtraSmokePlayer' });
    upsertLink({ guildId: WARM_GUILD, userId: WARM_MOVE_USER, platform: 'xbox', gamertag: 'MoveSmokePlayer' });
    patchGuildSetting(WARM_GUILD, 'teleports.warmupSeconds', 2, { actorId: WARM_USER });
    patchGuildSetting(WARM_GUILD, 'teleports.cooldownSeconds', 60, { actorId: WARM_USER });
    patchGuildSetting(WARM_GUILD, 'teleports.maxHomeSlots', 2, { actorId: WARM_USER });
    saveHome({ guildId: WARM_GUILD, userId: WARM_USER, slot: 1, x: 1.5, y: 2, z: 3.5 });
    saveHome({ guildId: WARM_GUILD, userId: WARM_LOCK_USER, slot: 1, x: 4, y: 5, z: 6 });
    saveHome({ guildId: WARM_GUILD, userId: WARM_EXTRA_USER, slot: 1, x: 7, y: 8, z: 9 });
    saveHome({ guildId: WARM_GUILD, userId: WARM_MOVE_USER, slot: 1, x: 11, y: 12, z: 13 });

    const events = [];
    const conn = {
      connected: true,
      request: async (command) => {
        events.push(command);
        return '';
      },
    };
    const now = 1_000_000;
    const result = await executeTeleport({
      guildId: WARM_GUILD,
      userId: WARM_USER,
      action: 'home',
      slot: 1,
      connection: conn,
      now,
      sleep: async (ms) => events.push(`sleep:${ms}`),
    });
    if (!result.ok || result.warmupSeconds !== 2) throw new Error(`warmup result: ${JSON.stringify(result)}`);
    const sayAt = events.findIndex((entry) => entry.startsWith('global.say') && entry.includes('WarmSmokePlayer in 2s'));
    const sleepAt = events.findIndex((entry) => entry === 'sleep:2000');
    const moveAt = events.findIndex((entry) => entry.includes('global.teleportpos') && entry.includes('"WarmSmokePlayer"'));
    if (!(sayAt >= 0 && sleepAt > sayAt && moveAt > sleepAt)) {
      throw new Error(`warmup order: ${JSON.stringify(events)}`);
    }
    const cooldown = getDb()
      .prepare('SELECT expires_at FROM player_cooldowns WHERE guild_id = ? AND user_id = ? AND action_key = ?')
      .get(WARM_GUILD, WARM_USER, 'tp:home');
    if (Number(cooldown?.expires_at) !== now + 2000 + 60_000) {
      throw new Error(`cooldown should start after warmup: ${cooldown?.expires_at}`);
    }

    const cancelCommands = [];
    const cancelConn = {
      connected: true,
      request: async (command) => {
        cancelCommands.push(command);
        return '';
      },
    };
    const cancelled = await executeTeleport({
      guildId: WARM_GUILD,
      userId: WARM_LOCK_USER,
      action: 'home',
      slot: 1,
      connection: cancelConn,
      now,
      sleep: async (ms) => {
        setCombatLock({ guildId: WARM_GUILD, userId: WARM_LOCK_USER, lockedUntil: now + ms + 10_000, reason: 'test', now });
      },
    });
    if (cancelled.ok || cancelled.reason !== 'combat-lock-warmup' || cancelCommands.some((command) => command.includes('global.teleportpos'))) {
      throw new Error(`warmup Combat Lock cancellation: ${JSON.stringify(cancelled)}`);
    }

    const extraCommands = [];
    const extraConn = {
      connected: true,
      request: async (command) => {
        extraCommands.push(command);
        if (command.startsWith('server.printpos')) return '(1, 2, 3)';
        return '';
      },
    };
    let duringWarmup = null;
    const concurrent = await executeTeleport({
      guildId: WARM_GUILD,
      userId: WARM_EXTRA_USER,
      action: 'home',
      slot: 1,
      connection: extraConn,
      now,
      sleep: async () => {
        duringWarmup = await executeTeleport({
          guildId: WARM_GUILD,
          userId: WARM_EXTRA_USER,
          action: 'home',
          slot: 1,
          connection: extraConn,
          now,
          sleep: async () => {},
        });
      },
    });
    if (!concurrent.ok || duringWarmup?.ok || duringWarmup?.reason !== 'warmup') {
      throw new Error(`warmup should block a concurrent teleport: ${JSON.stringify({ concurrent, duringWarmup })}`);
    }

    const moveCommands = [];
    let movePrints = 0;
    const moveConn = {
      connected: true,
      request: async (command) => {
        moveCommands.push(command);
        if (command.startsWith('server.printpos')) {
          movePrints += 1;
          return movePrints === 1 ? '(1, 2, 3)' : '(20, 2, 3)';
        }
        return '';
      },
    };
    const movedCancel = await executeTeleport({
      guildId: WARM_GUILD,
      userId: WARM_MOVE_USER,
      action: 'home',
      slot: 1,
      connection: moveConn,
      now,
      sleep: async () => {},
    });
    if (movedCancel.ok || movedCancel.reason !== 'moved' || moveCommands.some((command) => command.includes('global.teleportpos'))) {
      throw new Error(`warmup should cancel when the player moves: ${JSON.stringify(movedCancel)}`);
    }
  });

  await okAsync('pending summon requests show Accept/Decline buttons and Accept moves the teammate', async () => {
    ensureGuild({ id: SUMMON_GUILD, name: 'Summon Smoke' });
    upsertLink({ guildId: SUMMON_GUILD, userId: SUMMON_LEAD, platform: 'xbox', gamertag: 'LeadSmokePlayer' });
    upsertLink({ guildId: SUMMON_GUILD, userId: SUMMON_MATE, platform: 'xbox', gamertag: 'MateSmokePlayer' });
    const team = createTeam({ guildId: SUMMON_GUILD, name: 'Summon Team', tag: 'ST', ownerId: SUMMON_LEAD });
    addMember(team.id, SUMMON_GUILD, SUMMON_MATE);
    patchGuildSetting(SUMMON_GUILD, 'teleports.warmupSeconds', 0, { actorId: SUMMON_LEAD });
    patchGuildSetting(SUMMON_GUILD, 'teleports.teamCooldownSeconds', 0, { actorId: SUMMON_LEAD });

    const commands = [];
    const conn = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command === 'playerlist') {
          return JSON.stringify([
            { displayname: 'LeadSmokePlayer', posi: '(25,10,40)' },
            { displayname: 'MateSmokePlayer', posi: '(26,10,40)' },
          ]);
        }
        if (command.startsWith('server.printpos')) return '(25, 10, 40)';
        return '';
      },
    };
    const previousRcon = runtime.rconManager;
    runtime.rconManager = { connectionFor: (guildId) => (String(guildId) === SUMMON_GUILD ? conn : null) };
    try {
      const request = await createTeamSummonRequest({
        guildId: SUMMON_GUILD,
        fromUserId: SUMMON_LEAD,
        toUserId: SUMMON_MATE,
        connection: conn,
        now: Date.now(),
      });
      if (!request.ok) throw new Error(`summon request failed: ${JSON.stringify(request)}`);
      const base = Date.now();
      for (let index = 1; index <= 4; index += 1) {
        createSummonRequest({
          guildId: SUMMON_GUILD,
          fromUserId: SUMMON_LEAD,
          toUserId: SUMMON_MATE,
          expiresAt: base + 600_000,
          now: base + index,
        });
      }
      const pending = listPendingSummonRequests(SUMMON_GUILD, SUMMON_MATE, Date.now());
      if (pending.length !== 5) throw new Error(`pending count ${pending.length}`);

      const ctx = makeCtx();
      ctx.guildId = SUMMON_GUILD;
      ctx.userId = SUMMON_MATE;
      ctx.member = {
        id: SUMMON_MATE,
        displayName: 'Mate',
        user: { id: SUMMON_MATE, username: 'mate' },
        roles: { cache: new Map() },
        permissions: { has: () => true },
      };
      ctx.guild = { ...ctx.guild, id: SUMMON_GUILD, ownerId: SUMMON_LEAD, members: { fetch: async () => null } };
      const rendered = await playerPanel.render({ ctx, params: {} });
      const fields = rendered.embeds[0]?.data?.fields ?? [];
      if (!fields.some((field) => field.name === 'Pending summons · 5' && field.value.includes('LeadSmokePlayer'))) {
        throw new Error('pending summon field is missing');
      }
      const buttons = rendered.components.flatMap((actionRow) => actionRow.toJSON().components);
      if (!buttons.some((component) => component.label === 'Accept 1') || !buttons.some((component) => component.label === 'Decline 1')) {
        throw new Error(`pending buttons missing: ${buttons.map((component) => component.label).join(', ')}`);
      }
      if (!buttons.some((component) => component.label === 'Pending Summons (5)')) {
        throw new Error(`all pending button missing: ${buttons.map((component) => component.label).join(', ')}`);
      }
      const limitIssues = payloadLimitIssues(rendered);
      if (limitIssues.length > 0) throw new Error(`player panel limits: ${limitIssues.join('; ')}`);

      const pageOne = await summonsPanel.render({ ctx, params: { page: 1 } });
      const pageTwo = await summonsPanel.render({ ctx, params: { page: 2 } });
      const pageOneButtons = pageOne.components.flatMap((actionRow) => actionRow.toJSON().components);
      const pageTwoButtons = pageTwo.components.flatMap((actionRow) => actionRow.toJSON().components);
      const acceptIds = [...pageOneButtons, ...pageTwoButtons]
        .filter((component) => component.label?.startsWith('Accept '))
        .map((component) => component.custom_id.split(':')[3]);
      if (new Set(acceptIds).size !== 5) throw new Error(`pending panel did not show all requests: ${acceptIds.length}`);
      if (payloadLimitIssues(pageOne, 'summons page 1').length > 0) throw new Error('summons page 1 limits');
      if (payloadLimitIssues(pageTwo, 'summons page 2').length > 0) throw new Error('summons page 2 limits');
      const oldButton = pageTwoButtons.find((component) => component.custom_id.includes(request.request.id) && component.label?.startsWith('Accept '));
      if (!oldButton) throw new Error('old pending request button missing from page 2');

      const compCtx = makeCtx();
      compCtx.guildId = SUMMON_GUILD;
      compCtx.userId = SUMMON_MATE;
      compCtx.member = ctx.member;
      compCtx.guild = ctx.guild;
      compCtx.isComponent = true;
      compCtx.args = oldButton.custom_id.split(':').slice(2);
      compCtx.values = [];
      compCtx.deferUpdate = async () => {
        compCtx.deferred = true;
      };
      await summonsComponent.execute(compCtx);
      const notice = compCtx.panelCalls[0]?.params?.notice ?? '';
      if (!notice.includes('Teleported **MateSmokePlayer**')) {
        throw new Error(`summon accept reply: ${notice}`);
      }
      if (getSummonRequest(request.request.id)?.status !== 'accepted') throw new Error('summon request was not accepted');
      if (!commands.some((command) => command.includes('global.teleportpos') && command.includes('"MateSmokePlayer"'))) {
        throw new Error(`summon teleport command missing: ${commands.join(' | ')}`);
      }
      const declineButton = pageOneButtons.find((component) => component.label === 'Decline 1');
      const declineCtx = makeCtx();
      declineCtx.guildId = SUMMON_GUILD;
      declineCtx.userId = SUMMON_MATE;
      declineCtx.member = ctx.member;
      declineCtx.guild = ctx.guild;
      declineCtx.isComponent = true;
      declineCtx.args = declineButton.custom_id.split(':').slice(2);
      await summonsComponent.execute(declineCtx);
      if (getSummonRequest(declineCtx.args[1])?.status !== 'declined') throw new Error('summon request was not declined');
    } finally {
      runtime.rconManager = previousRcon;
    }
  });

  await okAsync('Dial-A-Ride grants fuel only to fuel vehicles and rockets only to rocket-capable helis', async () => {
    ensureGuild({ id: RIDE_GUILD, name: 'Dial A Ride Smoke' });
    upsertLink({ guildId: RIDE_GUILD, userId: RIDE_USER, platform: 'xbox', gamertag: 'RideSmokePlayer' });
    const vehicles = DIAL_A_RIDE_VEHICLES.map((vehicle) => {
      if (vehicle.id === 'attackheli') return { ...vehicle, giveFuel: true, fuelAmount: 60, giveRockets: true, rocketAmount: 4 };
      if (vehicle.id === 'scrap') return { ...vehicle, giveFuel: false, fuelAmount: 55, giveRockets: true, rocketAmount: 6 };
      if (vehicle.id === 'horse') return { ...vehicle, giveFuel: true, giveRockets: true, fuelAmount: 99, rocketAmount: 9 };
      if (vehicle.id === 'rhib') return { ...vehicle, giveFuel: false, giveRockets: true, rocketAmount: 5 };
      return vehicle;
    });
    patchGuildSetting(RIDE_GUILD, 'dialARide.vehicles', vehicles, { actorId: RIDE_USER });
    patchGuildSetting(RIDE_GUILD, 'dialARide.fuelAmount', 77, { actorId: RIDE_USER });
    const cfg = normalizeDialARideConfig(getGuildSettings(RIDE_GUILD));
    const horseCfg = cfg.vehicles.find((vehicle) => vehicle.id === 'horse');
    if (horseCfg.needsFuel || horseCfg.giveFuel || horseCfg.canUseRockets || horseCfg.giveRockets || horseCfg.fuelAmount !== 0 || horseCfg.rocketAmount !== 0) {
      throw new Error(`horse capability: ${JSON.stringify(horseCfg)}`);
    }
    const scrapCfg = cfg.vehicles.find((vehicle) => vehicle.id === 'scrap');
    if (!scrapCfg.canUseRockets || !scrapCfg.giveRockets || scrapCfg.giveFuel) {
      throw new Error(`scrap config: ${JSON.stringify(scrapCfg)}`);
    }
    const rhibCfg = cfg.vehicles.find((vehicle) => vehicle.id === 'rhib');
    if (rhibCfg.giveRockets || rhibCfg.rocketAmount !== 0) throw new Error(`rhib rockets: ${JSON.stringify(rhibCfg)}`);

    const commands = [];
    const conn = {
      connected: true,
      request: async (command) => {
        commands.push(command);
        if (command.startsWith('server.printpos')) return '(50, 12, 60)';
        return '';
      },
    };
    const attack = await executeDialARide({
      guildId: RIDE_GUILD,
      userId: RIDE_USER,
      vehicleId: 'attackheli',
      connection: conn,
      now: 1000,
    });
    if (
      !attack.ok ||
      !attack.grants?.some((grant) => grant.shortname === 'lowgradefuel' && grant.quantity === 60) ||
      !attack.grants?.some((grant) => grant.shortname === 'ammo.rocket.hv' && grant.quantity === 4)
    ) {
      throw new Error(`attack heli grants: ${JSON.stringify(attack.grants)}`);
    }
    const scrap = await executeDialARide({
      guildId: RIDE_GUILD,
      userId: RIDE_USER,
      vehicleId: 'scrap',
      connection: conn,
      now: 1000,
    });
    if (
      !scrap.ok ||
      scrap.grants.some((grant) => grant.shortname === 'lowgradefuel') ||
      !scrap.grants.some((grant) => grant.shortname === 'ammo.rocket.hv' && grant.quantity === 6)
    ) {
      throw new Error(`scrap heli grants: ${JSON.stringify(scrap.grants)}`);
    }
    const horse = await executeDialARide({
      guildId: RIDE_GUILD,
      userId: RIDE_USER,
      vehicleId: 'horse',
      connection: conn,
      now: 1000,
    });
    if (
      !horse.ok ||
      horse.grants.some((grant) => grant.shortname === 'lowgradefuel' || grant.shortname.startsWith('ammo.rocket'))
    ) {
      throw new Error(`horse grants: ${JSON.stringify(horse.grants)}`);
    }
    const rhib = await executeDialARide({
      guildId: RIDE_GUILD,
      userId: RIDE_USER,
      vehicleId: 'rhib',
      connection: conn,
      now: 1000,
    });
    if (
      !rhib.ok ||
      rhib.grants.some((grant) => grant.shortname === 'lowgradefuel' || grant.shortname.startsWith('ammo.rocket'))
    ) {
      throw new Error(`rhib grants: ${JSON.stringify(rhib.grants)}`);
    }
    if (!commands.some((command) => command.startsWith('entity.spawn attackhelicopter.entity'))) {
      throw new Error('attack heli spawn command missing');
    }
  });

  await okAsync('vehicle settings panel toggles fuel/rockets and saves amounts', async () => {
    const ctx = makeCtx();
    ctx.guildId = RIDE_GUILD;
    ctx.userId = RIDE_USER;
    const panel = await vehicleSettingsPanel.render({ ctx, params: { vehicleId: 'attackheli' } });
    const labels = panel.components.flatMap((actionRow) => actionRow.toJSON().components).map((component) => component.label);
    if (!labels.includes('Fuel: On') || !labels.includes('Rockets: On') || !labels.includes('Rocket Amount: 4')) {
      throw new Error(`vehicle panel controls: ${labels.join(', ')}`);
    }
    const panelLimits = payloadLimitIssues(panel, 'vehicle settings');
    if (panelLimits.length > 0) throw new Error(panelLimits.join('; '));

    const toggleFuel = makeCtx();
    toggleFuel.guildId = RIDE_GUILD;
    toggleFuel.userId = RIDE_USER;
    toggleFuel.args = ['fuel', 'attackheli'];
    await vehicleSettingsComponent.execute(toggleFuel);
    let cfg = normalizeDialARideConfig(getGuildSettings(RIDE_GUILD));
    if (cfg.vehicles.find((vehicle) => vehicle.id === 'attackheli')?.giveFuel !== false) {
      throw new Error('fuel toggle did not save');
    }

    const rocketAmount = makeCtx();
    rocketAmount.guildId = RIDE_GUILD;
    rocketAmount.userId = RIDE_USER;
    rocketAmount.args = ['rocket-amount', 'attackheli'];
    rocketAmount.isModal = true;
    rocketAmount.option = (name) => (name === 'value' ? '12' : null);
    await vehicleSettingsComponent.execute(rocketAmount);
    cfg = normalizeDialARideConfig(getGuildSettings(RIDE_GUILD));
    if (cfg.vehicles.find((vehicle) => vehicle.id === 'attackheli')?.rocketAmount !== 12) {
      throw new Error('rocket amount modal did not save');
    }

    const horseFuel = makeCtx();
    horseFuel.guildId = RIDE_GUILD;
    horseFuel.userId = RIDE_USER;
    horseFuel.args = ['fuel', 'horse'];
    let rejected = '';
    try {
      await vehicleSettingsComponent.execute(horseFuel);
    } catch (error) {
      rejected = error.message;
    }
    if (!/does not use Low Grade Fuel/i.test(rejected)) throw new Error(`horse fuel toggle was accepted: ${rejected}`);
  });

  await okAsync('player count and queue channels lock to view only', async () => {
    const guildId = '910000000000000109';
    const staffId = '910000000000000110';
    const overwrites = new Map();
    const edits = [];
    const bit = (name, current, value) => {
      const mask = PermissionFlagsBits[name];
      if (!mask) return current;
      return value ? current | mask : current & ~mask;
    };
    const channel = {
      id: '910000000000000111',
      name: 'players-queue',
      guild: { id: guildId, roles: { everyone: { id: guildId } } },
      parent: { permissionOverwrites: { cache: new Map([[staffId, {}]]) } },
      permissionOverwrites: {
        cache: overwrites,
        edit: async (id, permissions) => {
          edits.push(String(id));
          const current = overwrites.get(String(id)) ?? { allow: 0n, deny: 0n };
          let allow = BigInt(current.allow ?? 0);
          let deny = BigInt(current.deny ?? 0);
          for (const [name, value] of Object.entries(permissions ?? {})) {
            allow = bit(name, allow, value);
            deny = bit(name, deny, !value);
          }
          overwrites.set(String(id), { allow, deny });
        },
      },
    };
    if (!isStatsChannel(channel)) throw new Error('stats channel was not detected');
    const changed = await ensureStatsChannelReadOnly(channel);
    if (!changed) throw new Error('stats channel lock made no changes');
    const everyone = overwrites.get(guildId);
    const staff = overwrites.get(staffId);
    if (!everyone || !(everyone.allow & PermissionFlagsBits.ViewChannel) || !(everyone.deny & PermissionFlagsBits.SendMessages)) {
      throw new Error(`stats @everyone overwrite: ${JSON.stringify(everyone)}`);
    }
    if (!staff || !(staff.deny & PermissionFlagsBits.SendMessages)) {
      throw new Error(`stats staff overwrite: ${JSON.stringify(staff)}`);
    }
    const again = await ensureStatsChannelReadOnly(channel);
    if (again || edits.length !== 2) throw new Error('stats channel lock repeated API edits');
  });
}
