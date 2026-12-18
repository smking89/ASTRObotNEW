import { ensureGuild, patchGuildSetting } from '../src/db/repositories/guilds.js';
import { upsertLink } from '../src/db/repositories/links.js';
import { getAdminScopeLog } from '../src/db/repositories/admin-scope.js';
import {
  buildNativeBanSyncCommands,
  clearAdminScopeOwnerCache,
  handleAdminScopeConsoleEvent,
  isAdminScopeOwner,
  parseGlobalPlayersReply,
  parseGlobalUsersReply,
  updateAdminScopeSettings,
} from '../src/services/admin-scope.js';
import { parseLine } from '../src/services/rcon/parser.js';
import adminScopePanel from '../src/panels/admin-scope.js';
import adminScopePanelCommand from '../src/commands/admin-scope/panel.js';
import adminScopeOpenAdmin from '../src/components/panel-open-admin.js';

/**
 * Focused Admin Scope smoke coverage. Called from scripts/smoke.js.
 */
export async function runAdminScopeSmoke({ ok, okAsync }) {
  const OWNER = '930000000000000900';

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
  });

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
    ensureGuild({ id: guildId, name: 'Admin Scope Active Staff Guild' });
    patchGuildSetting(guildId, 'access.staffRoleIds', [staffRoleId]);
    upsertLink({ guildId, userId: staffId, platform: 'xbox', gamertag: 'ActiveStaffGT' });
    upsertLink({ guildId, userId: recipientId, platform: 'xbox', gamertag: 'ActiveRecipientGT' });
    await updateAdminScopeSettings(
      guildId,
      {
        enabled: true,
        restricted_items: ['rocket.launcher'],
        punishment_type: 'kick',
        target_scope: 'both',
        inventory_cleanup_mode: 'full_wipe',
        strip_staff_roles: false,
        revoke_ingame_auth: false,
        corpse_cleanup: false,
        dm_owner: false,
        log_channel_id: null,
        native_item_ban: false,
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
      name: 'Admin Scope Active Staff Guild',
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
    if (!enforcementCommands.some((command) => command.startsWith('kick "ActiveStaffGT"'))) {
      throw new Error(`active staff was not punished: ${enforcementCommands.join('; ')}`);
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
