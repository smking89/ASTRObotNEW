import { ensureGuild, getGuildSettings, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import {
  createAdminScopeTempban,
  getAdminScopeConfig,
  getAdminScopeLog,
  listAdminScopeLogs,
  listAdminScopeTempbans,
  saveAdminScopeConfig,
} from '../src/db/repositories/admin-scope.js';
import {
  adminScopeBanMessagePreview,
  buildAdminScopeBanMessage,
  buildNativeBanSyncCommands,
  clearAdminScopeOwnerCache,
  handleAdminScopeConsoleEvent,
  interceptRconAdminScope,
  isAdminScopeOwner,
  parseGlobalPlayersReply,
  parseGlobalUsersReply,
  parseRconDeliveryCommand,
  processDueAdminScopeTempbans,
  recordAdminScopeViolation,
  updateAdminScopeSettings,
} from '../src/services/admin-scope.js';
import { parseLine } from '../src/services/rcon/parser.js';
import { parseKitInfo, syncKitsFromServer } from '../src/services/kit-service.js';
import { createPendingBatch } from '../src/services/rcon-batch.js';
import {
  activeCustomEvent,
  finishCustomEvent,
  getCustomEventConfig as getCustomEventConfigForSmoke,
  joinCustomEvent,
  joinEventPlayer,
  saveCustomEventConfig,
  startCustomEvent,
} from '../src/services/custom-event-service.js';
import { EventScheduler } from '../src/services/event-scheduler.js';
import { runtime } from '../src/core/runtime.js';
import adminScopePanel from '../src/panels/admin-scope.js';
import adminScopePanelCommand from '../src/commands/admin-scope/panel.js';
import adminScopeComponent from '../src/components/admin-scope.js';
import adminScopeOpenAdmin from '../src/components/panel-open-admin.js';
import rconCommand from '../src/commands/rcon.js';
import rconComponent from '../src/components/rcon.js';

/**
 * Focused Admin Scope smoke coverage. Called from scripts/smoke.js.
 */
export async function runAdminScopeSmoke({ ok, okAsync }) {
  const OWNER = '930000000000000900';

  ok(
    'kit info parser reads synced kit contents',
    (() => {
      const items = parseKitInfo(
        '[KITMANAGER] Kit Info\nKit Name: [Vip]\nID: [0] Shortname: explosive.timed Amount: [5] Condition: [0] Container: [Main]\nID: [1] Shortname: rocket.launcher Amount: [1] Condition: [1] Container: [Belt]\n',
      );
      return (
        items.length === 2 &&
        items[0].shortname === 'explosive.timed' &&
        items[0].amount === 5 &&
        items[0].container === 'main' &&
        items[1].shortname === 'rocket.launcher' &&
        items[1].container === 'belt'
      );
    })(),
  );

  ok(
    'in-game Giving line keeps a missing staff actor unknown',
    (() => {
      const event = parseLine('[SERVER] Giving RecipientGT 2 x rocket.launcher', {
        guildId: '930000000000000101',
        serverId: 'default',
      });
      return (
        event?.kind === 'admin_spawn' &&
        event.actor === null &&
        event.target === 'RecipientGT' &&
        event.item === 'rocket.launcher' &&
        event.amount === 2
      );
    })(),
  );

  ok(
    'console global.players and global.users replies parse active names',
    (() => {
      const players = parseGlobalPlayersReply(
        ' id ;name ;ping ;snap ;updt ;posi ;dist ;\n0 ;StaffGT ;12 ;0 ;0 ;(0,0,0) ;0 ;\n1 ;RecipientGT ;22 ;0 ;0 ;(0,0,0) ;0 ;',
      );
      const users = parseGlobalUsersReply('<slot:"name">\n0:"StaffGT"\n1:"RecipientGT"\n2users\n');
      return (
        players.join(',') === 'StaffGT,RecipientGT' &&
        users.join(',') === 'StaffGT,RecipientGT' &&
        parseGlobalPlayersReply(' id ;name ;ping ;\n').length === 0 &&
        parseGlobalUsersReply('<slot:"name">\n0users\n').length === 0
      );
    })(),
  );

  await okAsync('Admin Scope owner check uses REST when the gateway guild has no ownerId', async () => {
    const guildId = '930000000000000111';
    ensureGuild({ id: guildId, name: 'Admin Scope Owner Guild' });
    clearAdminScopeOwnerCache();
    const guild = { id: guildId, name: 'Admin Scope Owner Guild', ownerId: undefined, channels: { cache: new Map() } };
    const restCalls = [];
    const client = {
      guilds: { cache: new Map(), fetch: async () => guild },
      rest: {
        get: async (route) => {
          restCalls.push(String(route));
          return { id: guildId, owner_id: OWNER };
        },
      },
      users: { cache: new Map(), fetch: async () => null },
    };
    const ctx = { guildId, userId: OWNER, guild, client, member: null };
    if (!(await isAdminScopeOwner(ctx))) throw new Error('owner was not recognized through REST owner_id');
    if (await isAdminScopeOwner({ ...ctx, userId: '930000000000000999' })) {
      throw new Error('non-owner passed the Admin Scope owner check');
    }
    if (restCalls.filter((route) => route.includes(guildId)).length !== 1) {
      throw new Error(`expected one cached REST owner lookup, got ${restCalls.length}`);
    }

    let opened = null;
    await adminScopePanelCommand.execute({
      ...ctx,
      deferred: false,
      replied: false,
      async defer() {
        this.deferred = true;
      },
      async panel(id, params) {
        opened = { id, params };
      },
    });
    if (opened?.id !== 'admin-scope') throw new Error('/admin-scope panel did not open the panel');

    let buttonOpened = null;
    await adminScopeOpenAdmin.execute({
      ...ctx,
      args: ['admin-scope'],
      async panel(id) {
        buttonOpened = id;
      },
    });
    if (buttonOpened !== 'admin-scope') throw new Error('Owner Panel button did not open Admin Scope');

    const payload = await adminScopePanel.render({ ctx, params: {} });
    const title = payload.embeds?.[0]?.data?.title ?? payload.embeds?.[0]?.toJSON?.().title;
    if (title !== 'Admin Scope' || !(payload.components?.length > 0)) {
      throw new Error(`Admin Scope panel rendered wrong: ${title}`);
    }
    if (payload.components.length > 5) throw new Error(`Admin Scope blacklist view has ${payload.components.length} action rows`);
    await updateAdminScopeSettings(
      ctx.guildId,
      { punishment_type: 'tempban', tempban_duration_seconds: 86400, restricted_items: ['rocket.launcher'] },
      { connection: null },
    );
    const previewPayload = await adminScopePanel.render({ ctx, params: { view: 'enforcement', preview: 'ban' } });
    if (previewPayload.components.length > 5) {
      throw new Error(`Admin Scope enforcement view has ${previewPayload.components.length} action rows (Discord maximum is 5)`);
    }
    const previewEmbed = previewPayload.embeds?.[0]?.toJSON?.() ?? previewPayload.embeds?.[0]?.data;
    const fieldNames = (previewEmbed?.fields ?? []).map((field) => field.name);
    const previewText = (previewEmbed?.fields ?? [])
      .filter((field) => field.name.includes('Ban Message Preview'))
      .map((field) => field.value)
      .join('\n');
    if (
      !fieldNames.includes('Discord Ban Message Preview') ||
      !fieldNames.includes('In-Game Ban Message Preview') ||
      !previewText.includes('ExampleAdmin') ||
      !previewText.includes('temporarily banned (1d)') ||
      !previewText.includes('2x') ||
      !previewText.includes('rocket.launcher') ||
      !previewText.includes('Preview only') ||
      previewText.includes('global.say')
    ) {
      throw new Error(`Admin Scope ban preview is incomplete: ${previewText}`);
    }
    let previewAction = null;
    await adminScopeComponent.execute({
      ...ctx,
      args: ['previewban'],
      async panel(id, params) {
        previewAction = { id, params };
      },
    });
    if (previewAction?.id !== 'admin-scope' || previewAction?.params?.preview !== 'ban') {
      throw new Error('Preview Messages button did not open the ban message preview');
    }
    let targetAction = null;
    await adminScopeComponent.execute({
      ...ctx,
      args: ['targettoggle'],
      async panel(id, params) {
        targetAction = { id, params };
      },
    });
    if (
      targetAction?.id !== 'admin-scope' ||
      targetAction?.params?.view !== 'enforcement' ||
      !String(targetAction?.params?.notice ?? '').includes('Both (Staff Violator + Recipient)')
    ) {
      throw new Error(`Target toggle failed: ${JSON.stringify(targetAction)}`);
    }
  });

  ok(
    'Admin Scope ban messages show the spawned item names and amounts',
    (() => {
      const messages = buildAdminScopeBanMessage({
        violation: {
          kitName: 'Starter',
          items: [
            { shortname: 'rocket.launcher', quantity: 2 },
            { shortname: 'lmg.m249', quantity: 1 },
          ],
        },
        violator: { gamertag: 'ModGT' },
        punishment: 'tempban',
        tempbanDurationSeconds: 7200,
        serverName: 'Rusthaven',
      });
      const preview = adminScopeBanMessagePreview({ restricted_items: ['lmg.m249'], punishment_type: 'permban' });
      const blockPreview = adminScopeBanMessagePreview({ restricted_items: ['lmg.m249'], punishment_type: 'block' });
      return (
        blockPreview.discord.includes('no ban message is sent') &&
        blockPreview.ingame.includes('Log & Block Only') &&
        messages.discord.includes('ModGT') &&
        messages.discord.includes('temporarily banned (2h)') &&
        messages.discord.includes('2x **Rocket Launcher**') &&
        messages.discord.includes('1x **M249**') &&
        messages.discord.includes('kit **Starter**') &&
        messages.ingame.startsWith('[Admin Scope] ModGT was temporarily banned (2h)') &&
        messages.ingame.includes('2x Rocket Launcher (rocket.launcher)') &&
        !messages.ingame.includes('**') &&
        preview.discord.includes('ExampleAdmin') &&
        preview.discord.includes('2x')
      );
    })(),
  );

  ok(
    'native item ban sync builds unban commands when turned off',
    (() => {
      const off = buildNativeBanSyncCommands({
        before: ['rocket.launcher', 'c4'],
        after: ['rocket.launcher', 'c4'],
        wasEnabled: true,
        isEnabled: false,
      });
      return (
        off.added.length === 0 &&
        off.removed.join(',') === 'rocket.launcher,c4' &&
        off.commands.includes('unbanitem "rocket.launcher"') &&
        off.commands.includes('unbanitem "c4"') &&
        off.commands.at(-1) === 'server.writecfg'
      );
    })(),
  );

  await okAsync('turning Native Item Ban Sync off unbans synced items on the server', async () => {
    const guildId = '930000000000000121';
    ensureGuild({ id: guildId, name: 'Admin Scope Native Sync Guild' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        native_item_ban: false,
        dm_owner: false,
        log_channel_id: null,
      },
      { connection: null },
    );
    const commands = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        commands.push(command);
        return 'Command executed';
      },
    };
    const enable = await updateAdminScopeSettings(guildId, { native_item_ban: true }, { connection });
    if (!enable.nativeSync.commands.includes('banitem "rocket.launcher" "NoItemSpawn"')) {
      throw new Error(`enabling sync did not ban the item: ${JSON.stringify(enable.nativeSync)}`);
    }
    commands.length = 0;
    const disable = await updateAdminScopeSettings(guildId, { native_item_ban: false }, { connection });
    if (
      disable.config.native_item_ban ||
      !disable.nativeSync.commands.includes('unbanitem "rocket.launcher"') ||
      !disable.nativeSync.commands.includes('server.writecfg') ||
      !commands.includes('unbanitem "rocket.launcher"')
    ) {
      throw new Error(`disabling sync did not unban the item: ${JSON.stringify({ commands, sync: disable.nativeSync })}`);
    }
  });

  await okAsync('missing staff actor with no active staff is log-only and never punishes the recipient', async () => {
    const guildId = '930000000000000131';
    const recipientId = '930000000000000132';
    ensureGuild({ id: guildId, name: 'Admin Scope Log Only Guild' });
    upsertLink({ guildId, userId: recipientId, platform: 'xbox', gamertag: 'LogOnlyRecipient' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        punishment_type: 'kick',
        target_scope: 'both',
        inventory_cleanup_mode: 'full_wipe',
        strip_staff_roles: true,
        revoke_ingame_auth: true,
        corpse_cleanup: true,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
      },
      { connection: null },
    );
    const guild = {
      id: guildId,
      name: 'Admin Scope Log Only Guild',
      ownerId: OWNER,
      channels: { cache: new Map() },
      members: { cache: new Map(), fetch: async () => null },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
      users: { cache: new Map(), fetch: async () => null },
    };
    const consoleCommands = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        if (command === 'global.players') {
          return ' id ;name ;ping ;\n0 ;LogOnlyRecipient ;20 ;\n';
        }
        if (command === 'global.users') {
          return '<slot:"name">\n0:"LogOnlyRecipient"\n1users\n';
        }
        consoleCommands.push(command);
        return 'Command executed';
      },
    };
    const event = parseLine('[SERVER] Giving LogOnlyRecipient 2 x rocket.launcher', {
      guildId,
      serverId: 'default',
    });
    const result = await handleAdminScopeConsoleEvent({
      connection,
      event,
      client,
      rconManager: { onlinePlayers: () => [] },
    });
    if (!result.handled || !result.unknownActor || result.actorIdentified) {
      throw new Error(`expected unknown actor log-only result: ${JSON.stringify(result)}`);
    }
    if (result.enforcement.phase !== 'Logged Only — Staff Actor Unknown') {
      throw new Error(`wrong phase: ${result.enforcement.phase}`);
    }
    if (result.enforcement.commands.length > 0 || consoleCommands.length > 0) {
      throw new Error(`unknown actor sent enforcement commands: ${consoleCommands.join(', ')}`);
    }
    if (result.violator.gamertag || result.recipient.gamertag !== 'LogOnlyRecipient') {
      throw new Error(`actor and recipient identities are wrong: ${JSON.stringify({ violator: result.violator, recipient: result.recipient })}`);
    }
    const row = getAdminScopeLog(result.caseId);
    if (!row || row.staff_violator.unknownActor !== true || row.recipient.gamertag !== 'LogOnlyRecipient') {
      throw new Error('log-only violation was not saved with an unknown actor and the recipient');
    }
  });

  await okAsync('missing staff actor finds the only active staff member and never targets the recipient', async () => {
    const guildId = '930000000000000141';
    const staffRoleId = '930000000000000142';
    const staffId = '930000000000000143';
    const recipientId = '930000000000000144';
    const announcementChannelId = '930000000000000145';
    ensureGuild({ id: guildId, name: 'Admin Scope Active Staff Guild' });
    patchGuildSetting(guildId, 'access.staffRoleIds', [staffRoleId]);
    upsertLink({ guildId, userId: staffId, platform: 'xbox', gamertag: 'ActiveStaffGT' });
    upsertLink({ guildId, userId: recipientId, platform: 'xbox', gamertag: 'ActiveRecipientGT' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        punishment_type: 'permban',
        target_scope: 'both',
        inventory_cleanup_mode: 'full_wipe',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: announcementChannelId,
        native_item_ban: false,
        discord_ban_message: true,
        ingame_ban_message: true,
      },
      { connection: null },
    );
    const staffMember = {
      id: staffId,
      user: { id: staffId, username: 'staffuser' },
      displayName: 'Staff',
      roles: { cache: new Map([[staffRoleId, { id: staffRoleId, name: 'Staff' }]]) },
      permissions: { has: () => false },
    };
    const announcementMessages = [];
    const announcementChannel = {
      id: announcementChannelId,
      isTextBased: () => true,
      send: async (payload) => {
        announcementMessages.push(payload);
        return { id: `announcement-${announcementMessages.length}` };
      },
    };
    const guild = {
      id: guildId,
      name: 'Admin Scope Active Staff Guild',
      ownerId: OWNER,
      channels: { cache: new Map([[announcementChannelId, announcementChannel]]) },
      members: {
        cache: new Map(),
        fetch: async (id) => (String(id) === staffId ? staffMember : null),
      },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
      users: { cache: new Map(), fetch: async () => null },
    };
    const enforcementCommands = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        if (command === 'global.players') {
          return ' id ;name ;ping ;\n0 ;ActiveStaffGT ;12 ;\n1 ;ActiveRecipientGT ;22 ;\n';
        }
        if (command === 'global.users') {
          return '<slot:"name">\n0:"ActiveStaffGT"\n1:"ActiveRecipientGT"\n2users\n';
        }
        enforcementCommands.push(command);
        return 'Command executed';
      },
    };
    const event = parseLine('[SERVER] Giving ActiveRecipientGT 2 x rocket.launcher', {
      guildId,
      serverId: 'default',
    });
    const result = await handleAdminScopeConsoleEvent({
      connection,
      event,
      client,
      rconManager: { onlinePlayers: () => [] },
    });
    if (!result.handled || result.unknownActor || !result.actorIdentified) {
      throw new Error(`expected active staff match result: ${JSON.stringify(result)}`);
    }
    if (result.violator.gamertag !== 'ActiveStaffGT' || result.recipient.gamertag !== 'ActiveRecipientGT') {
      throw new Error(`wrong identities: ${JSON.stringify({ violator: result.violator, recipient: result.recipient })}`);
    }
    if (!enforcementCommands.some((command) => command.startsWith('banid "ActiveStaffGT"'))) {
      throw new Error(`active staff was not banned: ${enforcementCommands.join('; ')}`);
    }
    const publicMessages = announcementMessages.filter((payload) => typeof payload.content === 'string');
    if (
      !result.enforcement.announcement?.discord?.sent ||
      !result.enforcement.announcement?.ingame?.sent ||
      publicMessages.length !== 1
    ) {
      throw new Error(`ban announcements were not sent: ${JSON.stringify(result.enforcement.announcement)}`);
    }
    const publicDiscord = publicMessages[0].content ?? '';
    if (
      !publicDiscord.includes('ActiveStaffGT') ||
      !publicDiscord.includes('permanently banned') ||
      !publicDiscord.includes('2x **Rocket Launcher** (\`rocket.launcher\`)') ||
      publicDiscord.includes('ActiveRecipientGT')
    ) {
      throw new Error(`Discord ban message is wrong: ${publicDiscord}`);
    }
    const ingameSay = enforcementCommands.find((command) => command.startsWith('global.say '));
    if (
      !ingameSay ||
      !ingameSay.includes('ActiveStaffGT was permanently banned') ||
      !ingameSay.includes('2x Rocket Launcher (rocket.launcher)') ||
      ingameSay.includes('ActiveRecipientGT')
    ) {
      throw new Error(`in-game ban message is wrong: ${ingameSay ?? '(missing)'}`);
    }
    if (!result.enforcement.commands.some((entry) => entry.action === 'announcement' && entry.ok)) {
      throw new Error('in-game ban announcement was not recorded in enforcement commands');
    }
    if (
      enforcementCommands.some((command) => command.includes('ActiveRecipientGT')) ||
      result.enforcement.commands.some((entry) => entry.command.includes('ActiveRecipientGT'))
    ) {
      throw new Error(`recipient was punished or wiped: ${enforcementCommands.join('; ')}`);
    }
    if (result.enforcement.recipientPunishable !== false) {
      throw new Error('missing-actor result marked the recipient as punishable');
    }
  });

  await okAsync('missing staff actor stays log-only when the owner is online', async () => {
    const guildId = '930000000000000146';
    const staffRoleId = '930000000000000147';
    const staffId = '930000000000000148';
    const recipientId = '930000000000000149';
    ensureGuild({ id: guildId, name: 'Admin Scope Owner Online Guild' });
    patchGuildSetting(guildId, 'access.staffRoleIds', [staffRoleId]);
    upsertLink({ guildId, userId: OWNER, platform: 'xbox', gamertag: 'OwnerOnlineGT' });
    upsertLink({ guildId, userId: staffId, platform: 'xbox', gamertag: 'OwnerOnlineStaffGT' });
    upsertLink({ guildId, userId: recipientId, platform: 'xbox', gamertag: 'OwnerOnlineRecipientGT' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        punishment_type: 'permban',
        target_scope: 'both',
        inventory_cleanup_mode: 'full_wipe',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
        discord_ban_message: true,
        ingame_ban_message: true,
      },
      { connection: null },
    );
    const staffMember = {
      id: staffId,
      user: { id: staffId, username: 'staffuser' },
      displayName: 'Staff',
      roles: { cache: new Map([[staffRoleId, { id: staffRoleId, name: 'Staff' }]]) },
      permissions: { has: () => false },
    };
    const guild = {
      id: guildId,
      name: 'Admin Scope Owner Online Guild',
      ownerId: OWNER,
      channels: { cache: new Map() },
      members: {
        cache: new Map(),
        fetch: async (id) => (String(id) === staffId ? staffMember : null),
      },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
      users: { cache: new Map(), fetch: async () => null },
    };
    const enforcementCommands = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        if (command === 'global.players') {
          return ' id ;name ;ping ;\n0 ;OwnerOnlineGT ;10 ;\n1 ;OwnerOnlineStaffGT ;12 ;\n2 ;OwnerOnlineRecipientGT ;22 ;\n';
        }
        if (command === 'global.users') {
          return '<slot:"name">\n0:"OwnerOnlineGT"\n1:"OwnerOnlineStaffGT"\n2:"OwnerOnlineRecipientGT"\n3users\n';
        }
        enforcementCommands.push(command);
        return 'Command executed';
      },
    };
    const event = parseLine('[SERVER] Giving OwnerOnlineRecipientGT 2 x rocket.launcher', {
      guildId,
      serverId: 'default',
    });
    const result = await handleAdminScopeConsoleEvent({
      connection,
      event,
      client,
      rconManager: { onlinePlayers: () => [] },
    });
    if (!result.handled || !result.unknownActor || result.actorIdentified) {
      throw new Error(`expected owner-online log-only result: ${JSON.stringify(result)}`);
    }
    if (result.staffLookup?.ownerOnline !== true || result.staffLookup?.actor !== null) {
      throw new Error(`owner-online lookup was not ambiguous: ${JSON.stringify(result.staffLookup)}`);
    }
    if (result.enforcement.phase !== 'Logged Only — Staff Actor Unknown') {
      throw new Error(`wrong owner-online phase: ${result.enforcement.phase}`);
    }
    if (result.enforcement.commands.length > 0 || enforcementCommands.length > 0) {
      throw new Error(`owner-online unknown actor sent enforcement commands: ${enforcementCommands.join('; ')}`);
    }
  });

  ok(
    'RCON delivery parser finds restricted item and kit commands',
    (() => {
      const item = parseRconDeliveryCommand('inventory.giveto "Bob" "rocket.launcher" 2');
      const kit = parseRconDeliveryCommand('kit givetoplayer "Vip" "Bob"');
      const spawn = parseRconDeliveryCommand('/spawnitem "explosive.timed" 3');
      const selfGive = parseRconDeliveryCommand('inventory.giveitem "ammo.rifle" 100');
      return (
        item?.kind === 'item' &&
        item.quantity === 2 &&
        item.recipientGamertag === 'Bob' &&
        item.candidates.includes('rocket.launcher') &&
        kit?.kind === 'kit' &&
        kit.candidates.includes('Vip') &&
        kit.recipientGamertag === 'Bob' &&
        spawn?.kind === 'item' &&
        spawn.quantity === 3 &&
        selfGive?.kind === 'item' &&
        selfGive.recipientGamertag === null &&
        parseRconDeliveryCommand('say hello') === null
      );
    })(),
  );

  await okAsync('RCON commands cannot bypass Admin Scope restricted item or kit blocks', async () => {
    const guildId = '930000000000000171';
    const staffRoleId = '930000000000000172';
    const staffId = '930000000000000173';
    const recipientId = '930000000000000174';
    ensureGuild({ id: guildId, name: 'Admin Scope RCON Guild' });
    patchGuildSetting(guildId, 'access.staffRoleIds', [staffRoleId]);
    upsertLink({ guildId, userId: staffId, platform: 'xbox', gamertag: 'RconStaffGT' });
    upsertLink({ guildId, userId: recipientId, platform: 'xbox', gamertag: 'RconRecipientGT' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        restricted_kits: ['Vip'],
        punishment_type: 'permban',
        target_scope: 'staff_only',
        inventory_cleanup_mode: 'off',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
        discord_ban_message: false,
        ingame_ban_message: false,
      },
      { connection: null },
    );
    const staffMember = {
      id: staffId,
      user: { id: staffId, username: 'rconstaff' },
      displayName: 'RCON Staff',
      roles: { cache: new Map([[staffRoleId, { id: staffRoleId, name: 'Staff' }]]) },
      permissions: { has: () => false },
    };
    const guild = {
      id: guildId,
      name: 'Admin Scope RCON Guild',
      ownerId: OWNER,
      channels: { cache: new Map() },
      members: {
        cache: new Map(),
        fetch: async (id) => (String(id) === staffId ? staffMember : null),
      },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
      users: { cache: new Map(), fetch: async () => null },
    };
    const consoleCommands = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        consoleCommands.push(command);
        return 'Command executed';
      },
    };
    const actor = {
      actorId: staffId,
      actorMember: staffMember,
      guild,
      client,
    };

    const itemScope = await interceptRconAdminScope({
      guildId,
      connection,
      commands: ['say ready', 'inventory.giveto "RconRecipientGT" "rocket.launcher" 2'],
      ...actor,
    });
    if (
      !itemScope.blocked ||
      itemScope.violation?.itemShortname !== 'rocket.launcher' ||
      itemScope.violation?.quantity !== 2 ||
      !consoleCommands.some((command) => command.startsWith('banid "RconStaffGT"')) ||
      consoleCommands.some((command) => command.startsWith('inventory.giveto'))
    ) {
      throw new Error(`RCON item bypass was not blocked: ${JSON.stringify({ itemScope, consoleCommands })}`);
    }

    consoleCommands.length = 0;
    const kitScope = await interceptRconAdminScope({
      guildId,
      connection,
      commands: ['kit givetoplayer "Vip" "RconRecipientGT"'],
      ...actor,
    });
    if (
      !kitScope.blocked ||
      String(kitScope.violation?.kitName ?? '').toLowerCase() !== 'vip' ||
      consoleCommands.some((command) => command.includes('kit givetoplayer'))
    ) {
      throw new Error(`RCON kit bypass was not blocked: ${JSON.stringify({ kitScope, consoleCommands })}`);
    }

    consoleCommands.length = 0;
    const reversedKitScope = await interceptRconAdminScope({
      guildId,
      connection,
      commands: ['kit give "RconRecipientGT" "Vip"'],
      ...actor,
    });
    if (
      !reversedKitScope.blocked ||
      reversedKitScope.recipient?.gamertag !== 'RconRecipientGT' ||
      consoleCommands.some((command) => command.includes('kit give'))
    ) {
      throw new Error(`reversed kit form was not handled: ${JSON.stringify({ reversedKitScope, consoleCommands })}`);
    }

    consoleCommands.length = 0;
    const ownerScope = await interceptRconAdminScope({
      guildId,
      connection,
      commands: ['inventory.giveto "RconRecipientGT" "rocket.launcher" 2'],
      actorId: OWNER,
      actorMember: null,
      guild,
      client,
    });
    if (ownerScope.blocked || !ownerScope.ownerBypass || consoleCommands.length > 0) {
      throw new Error(`owner RCON bypass failed: ${JSON.stringify({ ownerScope, consoleCommands })}`);
    }

    const previousRcon = runtime.rconManager;
    runtime.rconManager = { connectionFor: () => connection };
    try {
      consoleCommands.length = 0;
      let commandError = null;
      await rconCommand
        .execute({
          guildId,
          userId: staffId,
          guild,
          member: staffMember,
          client,
          grants: new Set(['player', 'staff', 'admin']),
          async defer() {},
          option: () => 'say hello\ninventory.giveto "RconRecipientGT" "rocket.launcher" 1',
          async reply() {},
        })
        .catch((error) => {
          commandError = error;
        });
      if (!String(commandError?.message ?? '').includes('Admin Scope blocked') || consoleCommands.some((command) => command.startsWith('inventory.giveto'))) {
        throw new Error(`/rcon bypass was not blocked: ${JSON.stringify({ message: commandError?.message, consoleCommands })}`);
      }

      const token = createPendingBatch({
        guildId,
        userId: staffId,
        commands: ['inventory.giveto "RconRecipientGT" "rocket.launcher" 1'],
      });
      consoleCommands.length = 0;
      let updated = null;
      let edited = null;
      let deferredUpdate = false;
      await rconComponent.execute({
        guildId,
        userId: staffId,
        guild,
        member: staffMember,
        client,
        grants: new Set(['player', 'staff', 'admin']),
        args: ['confirm', token],
        async update(payload) {
          updated = payload;
        },
        async deferUpdate() {
          deferredUpdate = true;
        },
        async edit(payload) {
          edited = payload;
        },
      });
      const editedEmbed = edited?.embeds?.[0]?.toJSON?.() ?? edited?.embeds?.[0]?.data;
      if (
        editedEmbed?.title !== 'Admin Scope blocked batch' ||
        !deferredUpdate ||
        updated !== null ||
        consoleCommands.some((command) => command.startsWith('inventory.giveto'))
      ) {
        throw new Error(`/rcon confirm bypass was not blocked: ${JSON.stringify({ title: editedEmbed?.title, deferredUpdate, consoleCommands })}`);
      }
    } finally {
      runtime.rconManager = previousRcon;
    }
  });

  await okAsync('Event RCON paths block restricted item deliveries for staff and scheduled starts', async () => {
    const guildId = '930000000000000175';
    const staffRoleId = '930000000000000176';
    const staffId = '930000000000000177';
    ensureGuild({ id: guildId, name: 'Admin Scope Event Guild' });
    patchGuildSetting(guildId, 'access.staffRoleIds', [staffRoleId]);
    upsertLink({ guildId, userId: staffId, platform: 'xbox', gamertag: 'EventStaffGT' });
    const regularId = '930000000000000179';
    upsertLink({ guildId, userId: regularId, platform: 'xbox', gamertag: 'EventRegularGT' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        restricted_kits: ['Vip'],
        punishment_type: 'permban',
        target_scope: 'staff_only',
        inventory_cleanup_mode: 'off',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
        discord_ban_message: false,
        ingame_ban_message: false,
      },
      { connection: null },
    );
    saveCustomEventConfig(guildId, 'gun_game', {
      enabled: true,
      center: { x: 1, y: 1, z: 1 },
      options: {
        requiresLobby: false,
        gunLadder: [
          { weapon: 'rock', ammo: null, ammoQuantity: 0, label: 'Rock' },
          { weapon: 'rocket.launcher', ammo: null, ammoQuantity: 0, label: 'RPG' },
        ],
        clearCommand: 'inventory.clear "{user}"',
        giveCommand: 'inventory.giveto "{user}" "{shortname}" {quantity}',
      },
    });
    const staffMember = {
      id: staffId,
      user: { id: staffId, username: 'eventstaff' },
      displayName: 'Event Staff',
      roles: { cache: new Map([[staffRoleId, { id: staffRoleId, name: 'Staff' }]]) },
      permissions: { has: () => false },
    };
    const guild = {
      id: guildId,
      name: 'Admin Scope Event Guild',
      ownerId: OWNER,
      channels: { cache: new Map() },
      members: {
        cache: new Map(),
        fetch: async (id) => (String(id) === staffId ? staffMember : null),
      },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
      users: { cache: new Map(), fetch: async () => null },
    };
    const sent = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        sent.push(command);
        return 'Command executed';
      },
    };

    let staffError = null;
    await startCustomEvent({
      guildId,
      type: 'gun_game',
      actorId: staffId,
      client,
      connection,
      now: Date.now(),
    }).catch((error) => {
      staffError = error;
    });
    if (
      !String(staffError?.message ?? '').includes('Admin Scope blocked') ||
      sent.some((command) => command.startsWith('inventory.giveto')) ||
      !sent.some((command) => command.startsWith('banid "EventStaffGT"')) ||
      activeCustomEvent(guildId, 'gun_game')
    ) {
      throw new Error(`event staff item bypass was not blocked: ${JSON.stringify({ message: staffError?.message, sent })}`);
    }

    sent.length = 0;
    joinCustomEvent({ guildId, type: 'gun_game', userId: staffId, now: Date.now() + 500 });
    const ownerResult = await startCustomEvent({
      guildId,
      type: 'gun_game',
      actorId: OWNER,
      client,
      connection,
      now: Date.now() + 1000,
    });
    if (
      !ownerResult?.event?.id ||
      !sent.some((command) => command.includes('inventory.giveto "EventStaffGT" "rock" 1')) ||
      sent.some((command) => command.startsWith('banid'))
    ) {
      throw new Error(`event owner bypass failed: ${JSON.stringify({ ownerResult, sent })}`);
    }
    await finishCustomEvent({ guildId, actorId: OWNER, now: Date.now() + 2000, client, connection });

    sent.length = 0;
    let scheduledError = null;
    await startCustomEvent({
      guildId,
      type: 'gun_game',
      actorId: null,
      source: 'schedule',
      client,
      connection,
      now: Date.now() + 3000,
    }).catch((error) => {
      scheduledError = error;
    });
    if (
      !String(scheduledError?.message ?? '').includes('Admin Scope blocked') ||
      sent.some((command) => command.startsWith('inventory.giveto')) ||
      sent.some((command) => command.startsWith('banid')) ||
      activeCustomEvent(guildId, 'gun_game')
    ) {
      throw new Error(`scheduled event bypass was not blocked: ${JSON.stringify({ message: scheduledError?.message, sent })}`);
    }

    sent.length = 0;
    let regularError = null;
    await startCustomEvent({
      guildId,
      type: 'gun_game',
      actorId: regularId,
      client,
      connection,
      now: Date.now() + 4000,
    }).catch((error) => {
      regularError = error;
    });
    if (
      !String(regularError?.message ?? '').includes('Admin Scope blocked') ||
      sent.some((command) => command.startsWith('inventory.giveto')) ||
      sent.some((command) => command.startsWith('banid')) ||
      activeCustomEvent(guildId, 'gun_game')
    ) {
      throw new Error(`non-staff event bypass was not blocked: ${JSON.stringify({ message: regularError?.message, sent })}`);
    }
  });

  await okAsync('Most Wanted event RCON kit delivery is blocked for non-owner staff', async () => {
    const guildId = '930000000000000186';
    const staffRoleId = '930000000000000187';
    const staffId = '930000000000000188';
    const targetId = '930000000000000189';
    ensureGuild({ id: guildId, name: 'Admin Scope Most Wanted Guild' });
    patchGuildSetting(guildId, 'access.staffRoleIds', [staffRoleId]);
    upsertLink({ guildId, userId: staffId, platform: 'xbox', gamertag: 'WantedStaffGT' });
    upsertLink({ guildId, userId: targetId, platform: 'xbox', gamertag: 'WantedTargetGT' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: [],
        restricted_kits: ['Vip'],
        punishment_type: 'permban',
        target_scope: 'staff_only',
        inventory_cleanup_mode: 'off',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
        discord_ban_message: false,
        ingame_ban_message: false,
      },
      { connection: null },
    );
    saveCustomEventConfig(guildId, 'most_wanted', {
      enabled: true,
      center: { x: 1, y: 1, z: 1 },
      options: { requiresLobby: false, kitName: 'Vip' },
    });
    const staffMember = {
      id: staffId,
      user: { id: staffId, username: 'wantedstaff' },
      displayName: 'Wanted Staff',
      roles: { cache: new Map([[staffRoleId, { id: staffRoleId, name: 'Staff' }]]) },
      permissions: { has: () => false },
    };
    const guild = {
      id: guildId,
      name: 'Admin Scope Most Wanted Guild',
      ownerId: OWNER,
      channels: { cache: new Map() },
      members: {
        cache: new Map(),
        fetch: async (id) => (String(id) === staffId ? staffMember : null),
      },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
      users: { cache: new Map(), fetch: async () => null },
    };
    const sent = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        sent.push(command);
        return 'Command executed';
      },
    };
    let error = null;
    await startCustomEvent({
      guildId,
      type: 'most_wanted',
      actorId: staffId,
      client,
      connection,
      rconManager: { onlinePlayers: () => ['WantedTargetGT'], connectionFor: () => connection },
      now: Date.now(),
    }).catch((caught) => {
      error = caught;
    });
    if (
      !String(error?.message ?? '').includes('Admin Scope blocked') ||
      sent.some((command) => command.includes('kit givetoplayer')) ||
      !sent.some((command) => command.startsWith('banid "WantedStaffGT"')) ||
      activeCustomEvent(guildId, 'most_wanted')
    ) {
      throw new Error(`Most Wanted kit bypass was not blocked: ${JSON.stringify({ message: error?.message, sent })}`);
    }
  });

  await okAsync('Owner-started event follow-up is blocked after staff config edit', async () => {
    const guildId = '930000000000000190';
    const staffRoleId = '930000000000000191';
    const staffId = '930000000000000192';
    ensureGuild({ id: guildId, name: 'Admin Scope Event Edit Guild' });
    patchGuildSetting(guildId, 'access.staffRoleIds', [staffRoleId]);
    upsertLink({ guildId, userId: staffId, platform: 'xbox', gamertag: 'EventEditStaffGT' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        restricted_kits: [],
        punishment_type: 'permban',
        target_scope: 'staff_only',
        inventory_cleanup_mode: 'off',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
        discord_ban_message: false,
        ingame_ban_message: false,
      },
      { connection: null },
    );
    saveCustomEventConfig(guildId, 'gun_game', {
      enabled: true,
      center: { x: 1, y: 1, z: 1 },
      options: {
        requiresLobby: false,
        gunLadder: [{ weapon: 'rock', ammo: null, ammoQuantity: 0, label: 'Rock' }],
        clearCommand: 'inventory.clear "{user}"',
        giveCommand: 'inventory.giveto "{user}" "{shortname}" {quantity}',
      },
    });
    const staffMember = {
      id: staffId,
      user: { id: staffId, username: 'eventeditstaff' },
      displayName: 'Event Edit Staff',
      roles: { cache: new Map([[staffRoleId, { id: staffRoleId, name: 'Staff' }]]) },
      permissions: { has: () => false },
    };
    const guild = {
      id: guildId,
      name: 'Admin Scope Event Edit Guild',
      ownerId: OWNER,
      channels: { cache: new Map() },
      members: {
        cache: new Map(),
        fetch: async (id) => (String(id) === staffId ? staffMember : null),
      },
    };
    const client = {
      guilds: { cache: new Map([[guildId, guild]]), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
      users: { cache: new Map(), fetch: async () => null },
    };
    const sent = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        sent.push(command);
        return 'Command executed';
      },
    };
    await startCustomEvent({
      guildId,
      type: 'gun_game',
      actorId: OWNER,
      client,
      connection,
      now: Date.now(),
    });
    saveCustomEventConfig(guildId, 'gun_game', {
      options: {
        gunLadder: [{ weapon: 'rocket.launcher', ammo: null, ammoQuantity: 0, label: 'RPG' }],
      },
    });
    sent.length = 0;
    let joinError = null;
    await joinEventPlayer({
      guildId,
      type: 'gun_game',
      userId: staffId,
      client,
      connection,
      source: 'discord',
      gamertag: 'EventEditStaffGT',
      now: Date.now() + 1000,
    }).catch((error) => {
      joinError = error;
    });
    if (
      !String(joinError?.message ?? '').includes('Admin Scope blocked') ||
      sent.some((command) => command.includes('inventory.giveto')) ||
      sent.some((command) => command.startsWith('banid'))
    ) {
      throw new Error(`edited event follow-up was not blocked: ${JSON.stringify({ message: joinError?.message, sent })}`);
    }
    await finishCustomEvent({ guildId, actorId: OWNER, now: Date.now() + 2000, client, connection });
  });

  await okAsync('Blocked scheduled event uses cooldown instead of a new case every tick', async () => {
    const guildId = '930000000000000193';
    ensureGuild({ id: guildId, name: 'Admin Scope Event Scheduler Guild' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        restricted_kits: [],
        punishment_type: 'permban',
        target_scope: 'staff_only',
        inventory_cleanup_mode: 'off',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
        discord_ban_message: false,
        ingame_ban_message: false,
      },
      { connection: null },
    );
    saveCustomEventConfig(guildId, 'gun_game', {
      enabled: true,
      center: { x: 1, y: 1, z: 1 },
      options: {
        requiresLobby: false,
        intervalMinutes: 60,
        gunLadder: [{ weapon: 'rocket.launcher', ammo: null, ammoQuantity: 0, label: 'RPG' }],
        clearCommand: 'inventory.clear "{user}"',
        giveCommand: 'inventory.giveto "{user}" "{shortname}" {quantity}',
      },
    });
    const sent = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        sent.push(command);
        return 'Command executed';
      },
    };
    const rconManager = {
      connectionFor: () => connection,
      onlinePlayers: () => [],
    };
    const base = Date.now();
    const scheduler = new EventScheduler({ client: null, rconManager, now: () => base });
    await scheduler.tick({ rconManager, now: base, tickMaintenance: async () => {} });
    const afterFirst = listAdminScopeLogs(guildId, 10).length;
    if (afterFirst !== 1 || sent.some((command) => command.includes('inventory.giveto'))) {
      throw new Error(`first blocked scheduled tick failed: ${JSON.stringify({ afterFirst, sent })}`);
    }
    await scheduler.tick({ rconManager, now: base + 30_000, tickMaintenance: async () => {} });
    const afterSecond = listAdminScopeLogs(guildId, 10).length;
    if (
      afterSecond !== 1 ||
      Number(getCustomEventConfigForSmoke(guildId, 'gun_game')?.options?.lastAutoRunAt) !== base
    ) {
      throw new Error(`blocked scheduled event retried too soon: ${JSON.stringify({ afterFirst, afterSecond })}`);
    }
    // Keep this row out of later scheduler checks that use a future clock.
    saveCustomEventConfig(guildId, 'gun_game', { enabled: false });
  });

  await okAsync('Admin Scope config schema normalizes defaults and patches', async () => {
    const guildId = '930000000000000181';
    ensureGuild({ id: guildId, name: 'Admin Scope Schema Guild' });
    const defaults = getAdminScopeConfig(guildId, 'default');
    const saved = saveAdminScopeConfig(
      guildId,
      { restricted_kits: [' Vip ', 'Vip'], punishment_type: 'invalid', inventory_cleanup_mode: 'item_only' },
      { serverId: 'default' },
    );
    if (
      defaults.inventory_cleanup_mode !== 'off' ||
      saved.punishment_type !== 'block' ||
      saved.restricted_kits.length !== 1 ||
      saved.restricted_kits[0] !== 'Vip' ||
      saved.inventory_cleanup_mode !== 'item_only'
    ) {
      throw new Error(`schema normalization failed: ${JSON.stringify({ defaults, saved })}`);
    }
  });

  await okAsync('item only cleanup is marked server-wide and skipped without a recipient', async () => {
    const guildId = '930000000000000182';
    ensureGuild({ id: guildId, name: 'Admin Scope Cleanup Guild' });
    const config = saveAdminScopeConfig(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        punishment_type: 'block',
        target_scope: 'staff_only',
        inventory_cleanup_mode: 'item_only',
        dm_owner: false,
        log_channel_id: null,
        discord_ban_message: false,
        ingame_ban_message: false,
      },
      { serverId: 'default' },
    );
    const sent = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      async request(command) {
        sent.push(command);
        return 'Command executed';
      },
    };
    const base = {
      config,
      guildId,
      serverId: 'default',
      connection,
      postSpawn: true,
      violation: {
        violationType: 'item',
        itemShortname: 'rocket.launcher',
        items: [{ shortname: 'rocket.launcher', quantity: 2 }],
        cleanupShortnames: ['rocket.launcher'],
        quantity: 2,
      },
      violator: { gamertag: 'CleanupStaffGT' },
    };
    const result = await recordAdminScopeViolation({ ...base, recipient: { gamertag: 'CleanupRecipientGT' } });
    if (
      result.enforcement.inventoryCleanup.serverWide !== true ||
      !result.enforcement.inventoryCleanup.status.includes('Server-wide') ||
      !result.enforcement.inventoryCleanup.status.includes('all players') ||
      !sent.includes('inventory.clearitemfromplayers "rocket.launcher"')
    ) {
      throw new Error(`server-wide item cleanup mismatch: ${JSON.stringify({ cleanup: result.enforcement.inventoryCleanup, sent })}`);
    }
    sent.length = 0;
    const skipped = await recordAdminScopeViolation({ ...base, recipient: { gamertag: null } });
    if (
      !skipped.enforcement.inventoryCleanup.status.includes('skipped') ||
      skipped.enforcement.inventoryCleanup.serverWide ||
      sent.some((command) => command.startsWith('inventory.clearitemfromplayers'))
    ) {
      throw new Error(`unlinked recipient cleanup was not skipped: ${JSON.stringify({ cleanup: skipped.enforcement.inventoryCleanup, sent })}`);
    }
  });

  await okAsync('kit sync stores server kit contents and keeps existing kit settings', async () => {
    const guildId = '930000000000000183';
    ensureGuild({ id: guildId, name: 'Admin Scope Kit Sync Guild' });
    patchGuildSetting(guildId, 'misc.kits', [
      { name: 'freekit', price: 250, rconCommand: 'kit givetoplayer "{kit}" "{user}"', roleId: null },
    ]);
    const connection = {
      connected: true,
      async request(command) {
        if (command === 'kit list') return '[KITMANAGER] Kit list\nfreekit\nVip\n';
        if (command === 'kit info "freekit"') {
          return '[KITMANAGER] Kit Info\nKit Name: [freekit]\nID: [0] Shortname: rocket.launcher Amount: [1] Condition: [1] Container: [Belt]\n';
        }
        if (command === 'kit info "Vip"') {
          return '[KITMANAGER] Kit Info\nKit Name: [Vip]\nID: [0] Shortname: explosive.timed Amount: [5] Condition: [0] Container: [Main]\n';
        }
        return '';
      },
    };
    const synced = await syncKitsFromServer({ guildId, connection });
    const kits = getGuildSettings(guildId).misc.kits;
    const free = kits.find((kit) => kit.name === 'freekit');
    const vip = kits.find((kit) => kit.name === 'Vip');
    if (
      !synced.added.includes('Vip') ||
      !synced.updated.includes('freekit') ||
      free?.price !== 250 ||
      free?.items?.[0]?.shortname !== 'rocket.launcher' ||
      free?.items?.[0]?.container !== 'belt' ||
      vip?.items?.[0]?.shortname !== 'explosive.timed' ||
      vip?.items?.[0]?.amount !== 5 ||
      vip?.items?.[0]?.container !== 'main'
    ) {
      throw new Error(`kit sync failed: ${JSON.stringify({ synced, kits })}`);
    }
  });

  await okAsync('expired temp-ban unbans an offline player and saves the config', async () => {
    const guildId = '930000000000000161';
    const now = Date.now();
    ensureGuild({ id: guildId, name: 'Admin Scope Offline Unban Guild' });
    const row = createAdminScopeTempban({
      caseId: 'AS-OFFLINE-TEST',
      guildId,
      serverId: 'default',
      playerId: 'OfflineStaffGT',
      expiresAt: now - 1_000,
      now: now - 7_200_000,
    });
    const sent = [];
    const connection = {
      guildId,
      serverId: 'default',
      connected: true,
      request: async (command) => {
        sent.push(command);
        return 'OK';
      },
    };
    const rconManager = { connections: new Map([['default', connection]]) };
    const results = await processDueAdminScopeTempbans({ now, rconManager });
    const updated = listAdminScopeTempbans(guildId).find((entry) => entry.id === row.id);
    if (
      results.length !== 1 ||
      !results[0].unbanned ||
      updated?.unbanned !== 1 ||
      sent.join('|') !== 'unban "OfflineStaffGT"|server.writecfg'
    ) {
      throw new Error(`offline temp-ban unban failed: ${JSON.stringify({ results, updated, sent })}`);
    }
  });

  await okAsync('Admin Scope panel denies non-owners', async () => {
    const guildId = '930000000000000151';
    ensureGuild({ id: guildId, name: 'Admin Scope Non-Owner Guild' });
    clearAdminScopeOwnerCache();
    const guild = { id: guildId, name: 'Admin Scope Non-Owner Guild', ownerId: undefined, channels: { cache: new Map() } };
    const client = {
      guilds: { cache: new Map(), fetch: async () => guild },
      rest: { get: async () => ({ id: guildId, owner_id: OWNER }) },
    };
    let denied = false;
    try {
      await adminScopePanel.render({
        ctx: { guildId, userId: '930000000000000999', guild, client, member: null },
        params: {},
      });
    } catch (error) {
      denied = error?.code === 'PERMISSION_DENIED' || /Server Owner/i.test(error?.userMessage ?? error?.message ?? '');
    }
    if (!denied) throw new Error('non-owner rendered the Admin Scope panel');
  });
}
