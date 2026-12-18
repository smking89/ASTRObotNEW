import crypto from 'node:crypto';
import { Routes } from 'discord.js';
import { COLORS } from '../config/constants.js';
import { getBrandName } from '../config/branding.js';
import {
  ADMIN_SCOPE_CLEANUP_LABELS,
  ADMIN_SCOPE_PUNISHMENT_LABELS,
  ADMIN_SCOPE_TARGET_LABELS,
} from '../config/admin-scope-schema.js';
import { ValidationError, PermissionError } from '../core/errors.js';
import { createLogger } from '../core/logger.js';
import { runtime } from '../core/runtime.js';
import { hasAccess, resolveGrants } from '../core/permissions.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { getLink, getLinkByGamertag, listLinks } from '../db/repositories/links.js';
import {
  createAdminScopeTempban,
  dueAdminScopeTempbans,
  getAdminScopeConfig,
  insertAdminScopeLog,
  markAdminScopeTempbanUnbanned,
  resolveAdminScopeServerId,
  saveAdminScopeConfig,
} from '../db/repositories/admin-scope.js';
import { allRustItems, getRustItem } from './rust-items.js';
import { STAFF_ROLE_PATTERN, isStaffMember } from './staff-service.js';
import { buildEmbed } from '../ui/embeds.js';
import { truncate } from '../utils/format.js';

const log = createLogger('admin-scope');

export const ADMIN_SCOPE_ITEM_CATEGORIES = Object.freeze([
  'Explosives',
  'Tier 3 Weapons',
  'Resources',
  'Components',
  'Admin/Special',
  'All',
]);

export { ADMIN_SCOPE_CLEANUP_LABELS, ADMIN_SCOPE_PUNISHMENT_LABELS, ADMIN_SCOPE_TARGET_LABELS };

export const ADMIN_SCOPE_KICK_MESSAGE = 'Admin Scope: Unauthorized item/kit spawn';

const TIER3_WEAPONS = new Set([
  'rifle.ak',
  'rifle.bolt',
  'rifle.l96',
  'rifle.lr300',
  'lmg.m249',
  'smg.mp5',
  'rocket.launcher',
  'grenade.launcher',
  'minigun',
  'heavy.flamethrower',
  'shotgun.pump',
]);

const SPECIAL_ITEMS = new Set([
  'c4',
  'explosive.timed',
  'rocket.launcher',
  'lmg.m249',
  'minigun',
  'grenade.launcher',
  'rifle.l96',
  'rifle.lr300',
  'rifle.ak',
  'rifle.bolt',
  'smg.mp5',
  'heavy.flamethrower',
  'blueprintbase',
  'scrap',
  'metal.refined',
  'lowgradefuel',
  'gunpowder',
  'sulfur.ore',
]);

/* ------------------------------------------------------------------ */
/* Config and owner helpers                                           */
/* ------------------------------------------------------------------ */

export function resolvePanelServerId(guildId, connection = null) {
  return connection?.serverId ?? resolveAdminScopeServerId(guildId, null);
}

export function getPanelAdminScopeConfig(guildId, connection = null) {
  return getAdminScopeConfig(guildId, resolvePanelServerId(guildId, connection));
}

const OWNER_CACHE_TTL_MS = 10 * 60 * 1000;
const adminScopeOwnerCache = new Map();

export function adminScopeOwnerId({ guild = null, member = null, client = null, guildId = null } = {}) {
  const ownerId =
    guild?.ownerId ??
    member?.guild?.ownerId ??
    (guildId ? client?.guilds?.cache?.get?.(String(guildId))?.ownerId : null) ??
    null;
  return ownerId ? String(ownerId) : null;
}

/** Clears the cached REST owner lookup. Used by tests. */
export function clearAdminScopeOwnerCache() {
  adminScopeOwnerCache.clear();
}

/**
 * Resolves the guild owner id. Gateway guild objects do not always include
 * owner_id, so fall back to the guild REST endpoint and cache the result.
 */
export async function resolveAdminScopeOwnerId({
  guild = null,
  member = null,
  client = null,
  guildId = null,
} = {}) {
  const direct = adminScopeOwnerId({ guild, member, client, guildId });
  if (direct) return direct;
  const effectiveClient = client ?? runtime.client ?? null;
  const resolvedGuildId = guildId ?? guild?.id ?? member?.guild?.id ?? null;
  if (!effectiveClient || !resolvedGuildId) return null;
  const key = String(resolvedGuildId);
  const cached = adminScopeOwnerCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.ownerId;

  let ownerId = null;
  try {
    if (typeof effectiveClient.rest?.get === 'function') {
      const payload = await effectiveClient.rest.get(Routes.guild(key));
      ownerId = payload?.owner_id ?? null;
    }
  } catch {
    ownerId = null;
  }
  if (!ownerId) {
    try {
      const fetched = await effectiveClient.guilds?.fetch?.(key, { force: true });
      ownerId = fetched?.ownerId ?? null;
    } catch {
      ownerId = null;
    }
  }
  if (!ownerId) return null;
  const value = String(ownerId);
  adminScopeOwnerCache.set(key, { ownerId: value, expiresAt: Date.now() + OWNER_CACHE_TTL_MS });
  return value;
}

export async function isAdminScopeOwner(ctx = {}) {
  const ownerId = await resolveAdminScopeOwnerId({
    guild: ctx.guild ?? null,
    member: ctx.member ?? null,
    client: ctx.client ?? null,
    guildId: ctx.guildId ?? null,
  });
  return Boolean(ownerId && ctx.userId && String(ownerId) === String(ctx.userId));
}

export async function assertAdminScopeOwner(ctx = {}) {
  if (await isAdminScopeOwner(ctx)) return;
  throw new PermissionError('Owner', {
    userMessage: 'Only the Server Owner can use Admin Scope.',
  });
}

/* ------------------------------------------------------------------ */
/* Item categories and blacklist helpers                               */
/* ------------------------------------------------------------------ */

function categoryForItem(item) {
  const shortname = String(item.shortnameLower ?? item.shortname ?? '').toLowerCase();
  const category = String(item.category ?? '');
  return {
    Explosives: category === 'Explosives',
    'Tier 3 Weapons': category === 'Weapons' && TIER3_WEAPONS.has(shortname),
    Resources: category === 'Resources',
    Components: category === 'Components',
    'Admin/Special': SPECIAL_ITEMS.has(shortname) || category === 'Misc',
    All: true,
  };
}

/** Items offered by the panel for one category, selected entries first. */
export function adminScopeCategoryItems(category = 'Explosives', { selected = [], limit = 25 } = {}) {
  const wanted = ADMIN_SCOPE_ITEM_CATEGORIES.includes(category) ? category : 'Explosives';
  const selectedSet = new Set((selected ?? []).map((entry) => String(entry).toLowerCase()));
  const all = allRustItems()
    .filter((item) => categoryForItem(item)[wanted])
    .map((item) => ({
      shortname: item.shortname,
      name: item.name,
      category: item.category,
      selected: selectedSet.has(item.shortnameLower),
    }));
  const chosen = all.filter((item) => item.selected);
  const rest = all.filter((item) => !item.selected);
  return [...chosen, ...rest].slice(0, Math.max(1, Math.min(25, Number(limit) || 25)));
}

export function normalizeAdminScopeItems(items = []) {
  return [...new Set((Array.isArray(items) ? items : []).map((entry) => String(entry ?? '').trim().toLowerCase()).filter(Boolean))];
}

/** Accepts an exact shortname, a catalog name, or any valid console shortname. */
export function resolveItemShortname(input) {
  const query = String(input ?? '').trim();
  if (!query) throw new ValidationError('Type an item shortname.');
  const catalog = getRustItem(query);
  if (catalog) return catalog.shortnameLower;
  const byName = allRustItems().find((item) => item.nameLower === query.toLowerCase());
  if (byName) return byName.shortnameLower;
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(query) || query.length > 80) {
    throw new ValidationError(`"${query.slice(0, 60)}" is not a valid Rust item shortname.`);
  }
  return query.toLowerCase();
}

/** Returns the restricted shortname matched by a console item token, or null. */
export function matchRestrictedItem(config, rawItem) {
  const raw = String(rawItem ?? '').trim();
  if (!raw) return null;
  const restricted = new Map(
    normalizeAdminScopeItems(config?.restricted_items ?? []).map((shortname) => [shortname, shortname]),
  );
  if (restricted.size === 0) return null;
  const lower = raw.toLowerCase();
  if (restricted.has(lower)) return restricted.get(lower);
  const catalog = getRustItem(raw);
  if (catalog && restricted.has(catalog.shortnameLower)) return restricted.get(catalog.shortnameLower);
  return null;
}

function kitItemEntries(kit, settings = null, guildId = null, kitName = null) {
  const name = String(kitName ?? kit?.name ?? '').toLowerCase();
  let source = kit;
  let items = Array.isArray(source?.items) ? source.items : [];
  // A partial kit object (name and price only) still gets Smart Kit Guard
  // contents from the registered kit in guild settings.
  if (items.length === 0 && name) {
    if (settings) {
      source = (settings.misc?.kits ?? []).find((entry) => String(entry.name).toLowerCase() === name);
      items = Array.isArray(source?.items) ? source.items : [];
    }
    if (items.length === 0 && guildId) {
      source = (getGuildSettings(guildId).misc?.kits ?? []).find(
        (entry) => String(entry.name).toLowerCase() === name,
      );
      items = Array.isArray(source?.items) ? source.items : [];
    }
  }
  return items
    .map((item) => {
      if (typeof item === 'string') {
        return { shortname: item.trim().toLowerCase(), quantity: 1 };
      }
      return {
        shortname: String(item?.shortname ?? '').trim().toLowerCase(),
        quantity: Math.max(1, Math.trunc(Number(item?.amount ?? item?.quantity) || 1)),
      };
    })
    .filter((item) => item.shortname);
}

/** Checks an explicit kit restriction and the Smart Kit Guard contents rule. */
export function evaluateKitRestriction(config, { kitName = null, kit = null, settings = null, guildId = null } = {}) {
  const name = String(kitName ?? kit?.name ?? '').trim();
  if (!name) return { restricted: false, explicit: false, items: [], cleanupShortnames: [] };
  const explicit = (config?.restricted_kits ?? []).some(
    (entry) => String(entry).toLowerCase() === name.toLowerCase(),
  );
  const items = [];
  const kitContents = kitItemEntries(kit, settings, guildId, name);
  if (config?.smart_kit_guard) {
    for (const entry of kitContents) {
      const hit = matchRestrictedItem(config, entry.shortname);
      if (hit) items.push({ shortname: hit, quantity: entry.quantity, smart: true });
    }
  }
  const cleanupShortnames = new Set(items.map((entry) => entry.shortname));
  if (explicit) {
    for (const entry of kitContents) cleanupShortnames.add(entry.shortname);
  }
  return {
    restricted: explicit || items.length > 0,
    explicit,
    kitName: name,
    items,
    kitContents,
    cleanupShortnames: [...cleanupShortnames],
  };
}

/** Kit names offered by the panel. Configured kits come first; saved names stay removable. */
export function adminScopeKitOptions({ settings = null, config = null } = {}) {
  const configured = (settings?.misc?.kits ?? [])
    .map((kit) => (typeof kit === 'string' ? kit : kit?.name))
    .map((name) => String(name ?? '').trim())
    .filter(Boolean);
  const restricted = normalizeAdminScopeItems(config?.restricted_kits ?? []);
  const seen = new Set();
  const names = [];
  for (const name of [...restricted, ...configured]) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  const restrictedSet = new Set(restricted);
  return names.map((name) => ({
    name,
    value: name.slice(0, 100),
    configured: configured.some((entry) => entry.toLowerCase() === name.toLowerCase()),
    selected: restrictedSet.has(name.toLowerCase()),
  }));
}

/** Evaluates one item, entity spawn or kit attempt against the blacklist. */
export function evaluateAdminScopeViolation(config, input = {}) {
  const kind = String(input.kind ?? 'item').toLowerCase();
  const quantity = Math.max(1, Math.trunc(Number(input.quantity) || 1));
  if (kind === 'kit') {
    const kitCheck = evaluateKitRestriction(config, input);
    return {
      restricted: kitCheck.restricted,
      violationType: 'kit',
      kitName: kitCheck.kitName ?? String(input.kitName ?? '').trim(),
      items: kitCheck.items ?? [],
      cleanupShortnames: kitCheck.cleanupShortnames ?? [],
      quantity: 1,
    };
  }
  const matched = matchRestrictedItem(config, input.shortname);
  return {
    restricted: Boolean(matched),
    violationType: kind === 'spawn' ? 'spawn' : 'item',
    itemShortname: matched,
    items: matched ? [{ shortname: matched, quantity }] : [],
    cleanupShortnames: matched ? [matched] : [],
    quantity,
  };
}

export function parseTempbanDuration(value) {
  const text = String(value ?? '').trim().toLowerCase();
  const match = /^(\d+)\s*(s|sec|secs|m|min|mins|h|hr|hrs|d|day|days|w|week|weeks)?$/.exec(text);
  if (!match) {
    throw new ValidationError('Temp-ban duration must look like `1h`, `12h`, `24h`, `7d` or `30d`.');
  }
  const amount = Number(match[1]);
  const unit = match[2] ?? 's';
  const multiplier =
    unit.startsWith('w') ? 604800 : unit.startsWith('d') ? 86400 : unit.startsWith('h') ? 3600 : unit.startsWith('m') ? 60 : 1;
  const seconds = amount * multiplier;
  if (!Number.isFinite(seconds) || seconds < 60 || seconds > 10 * 365 * 86400) {
    throw new ValidationError('Temp-ban duration must be between 1 minute and 10 years.');
  }
  return Math.trunc(seconds);
}

export function formatTempbanDuration(seconds) {
  const value = Math.max(1, Math.trunc(Number(seconds) || 0));
  if (value % 86400 === 0 && value >= 86400) return `${value / 86400}d`;
  if (value % 3600 === 0 && value >= 3600) return `${value / 3600}h`;
  if (value % 60 === 0 && value >= 60) return `${value / 60}m`;
  return `${value}s`;
}

/* ------------------------------------------------------------------ */
/* Identity resolution                                                 */
/* ------------------------------------------------------------------ */

async function resolveGuild(client, guildId) {
  const effectiveClient = client ?? runtime.client;
  if (!effectiveClient || !guildId) return null;
  const cached = effectiveClient.guilds?.cache?.get?.(String(guildId));
  if (cached) return cached;
  if (typeof effectiveClient.guilds?.fetch === 'function') {
    return await effectiveClient.guilds.fetch(String(guildId)).catch(() => null);
  }
  return null;
}

async function resolveMemberFor({ guildId, userId, member = null, guild = null, client = null }) {
  if (member) return member;
  if (!userId) return null;
  const guildObj = guild ?? (await resolveGuild(client, guildId));
  const cached = guildObj?.members?.cache?.get?.(String(userId));
  if (cached) return cached;
  if (typeof guildObj?.members?.fetch === 'function') {
    return await guildObj.members.fetch(String(userId)).catch(() => null);
  }
  return null;
}

/**
 * Resolves Discord, console and Koba identity for one player. Links are the
 * source for console ids; Koba columns are used when a deployment provides
 * them, with the console external id as the stable fallback.
 */
export async function resolveAdminScopeIdentity({
  guildId,
  userId = null,
  gamertag = null,
  member = null,
  guild = null,
  client = null,
} = {}) {
  let link = null;
  if (userId) link = getLink(guildId, userId);
  if (!link && gamertag) link = getLinkByGamertag(guildId, gamertag);
  const effectiveUserId = userId ?? link?.user_id ?? null;
  const resolvedMember = await resolveMemberFor({
    guildId,
    userId: effectiveUserId,
    member,
    guild,
    client,
  });
  const tag = gamertag ?? link?.gamertag ?? null;
  const discordUsername =
    resolvedMember?.user?.username ??
    resolvedMember?.username ??
    resolvedMember?.user?.globalName ??
    resolvedMember?.displayName ??
    null;
  const platform = link?.platform ?? null;
  return {
    discordId: effectiveUserId ? String(effectiveUserId) : null,
    discordUsername,
    platform,
    gamertag: tag,
    xboxGamertag: platform === 'xbox' || (!platform && tag) ? tag : null,
    psnId: platform === 'playstation' ? tag : null,
    kobaUsername: link?.koba_username ?? link?.koba_name ?? tag ?? discordUsername ?? null,
    kobaId: link?.koba_id ?? link?.external_id ?? (tag ? `console:${tag}` : null),
    linked: Boolean(link),
  };
}

export async function resolveAdminScopeActor({
  guildId,
  userId,
  member = null,
  guild = null,
  client = null,
  actorGrants = null,
  actorIsOwner = null,
  actorIsStaff = null,
}) {
  const guildObj = guild ?? (await resolveGuild(client, guildId));
  const ownerId = await resolveAdminScopeOwnerId({ guild: guildObj, client, guildId });
  const isOwner =
    actorIsOwner !== null && actorIsOwner !== undefined
      ? Boolean(actorIsOwner)
      : Boolean(ownerId && userId && String(ownerId) === String(userId));
  const resolvedMember = await resolveMemberFor({ guildId, userId, member, guild: guildObj, client });
  let isStaff = actorIsStaff;
  if (isStaff === null || isStaff === undefined) {
    if (actorGrants && typeof actorGrants.has === 'function') {
      isStaff = hasAccess(actorGrants, 'staff');
    } else if (resolvedMember) {
      isStaff = isStaffMember(resolvedMember, guildId);
      if (!isStaff && !actorGrants) {
        const grants = resolveGrants({
          member: resolvedMember,
          guild: guildObj,
          guildConfig: getGuildSettings(guildId),
          inTeam: false,
        });
        isStaff = hasAccess(grants, 'staff');
      }
    } else {
      isStaff = false;
    }
  }
  return {
    id: userId ? String(userId) : null,
    member: resolvedMember,
    guild: guildObj,
    isOwner,
    isStaff: Boolean(isStaff),
  };
}

/* ------------------------------------------------------------------ */
/* Enforcement and audit audit                                         */
/* ------------------------------------------------------------------ */

export function makeAdminScopeCaseId(now = Date.now()) {
  const date = new Date(Number(now));
  const stamp = [
    date.getUTCFullYear(),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0'),
  ].join('');
  return `AS-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

async function sendRcon(connection, command) {
  if (!connection) return { ok: false, error: 'RCON is not connected.' };
  if (connection.connected === false) return { ok: false, error: 'RCON is not connected.' };
  try {
    if (typeof connection.send === 'function') {
      await connection.send(command);
      return { ok: true, reply: '' };
    }
    if (typeof connection.request === 'function') {
      const reply = await connection.request(command, 5000);
      return { ok: true, reply: String(reply ?? '') };
    }
    return { ok: false, error: 'RCON connection cannot send commands.' };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  }
}

export function buildNativeBanSyncCommands({
  before = [],
  after = [],
  wasEnabled = false,
  isEnabled = true,
} = {}) {
  const beforeList = normalizeAdminScopeItems(before);
  const afterList = normalizeAdminScopeItems(after);
  const beforeSet = new Set(beforeList);
  const afterSet = new Set(afterList);
  let added = [];
  let removed = [];
  if (isEnabled) {
    added = wasEnabled ? afterList.filter((item) => !beforeSet.has(item)) : afterList;
    removed = wasEnabled ? beforeList.filter((item) => !afterSet.has(item)) : [];
  } else if (wasEnabled) {
    // Turning Native Item Ban Sync off lifts every item the sync banned.
    removed = beforeList;
  }
  const commands = [];
  for (const shortname of added) commands.push(`banitem "${shortname}" "NoItemSpawn"`);
  for (const shortname of removed) commands.push(`unbanitem "${shortname}"`);
  if (commands.length > 0) commands.push('server.writecfg');
  return { commands, added, removed };
}

async function syncNativeItemBans({ before, after, connection }) {
  const wasEnabled = Boolean(before?.native_item_ban);
  const isEnabled = Boolean(after.native_item_ban);
  if (!wasEnabled && !isEnabled) return { commands: [], results: [], added: [], removed: [] };
  const { commands, added, removed } = buildNativeBanSyncCommands({
    before: before?.restricted_items ?? [],
    after: after.restricted_items ?? [],
    wasEnabled,
    isEnabled,
  });
  const results = [];
  for (const command of commands) {
    results.push({ command, ...(await sendRcon(connection, command)) });
  }
  return { commands, results, added, removed };
}

/** Saves config and applies optional native banitem changes to the server. */
export async function updateAdminScopeSettings(
  guildId,
  patch = {},
  { serverId = null, connection = null, client = null } = {},
) {
  const resolvedServerId = serverId ?? connection?.serverId ?? resolveAdminScopeServerId(guildId, null);
  const before = getAdminScopeConfig(guildId, resolvedServerId);
  const after = saveAdminScopeConfig(guildId, patch, { serverId: resolvedServerId });
  const shouldSync =
    ('restricted_items' in patch || 'native_item_ban' in patch) &&
    (Boolean(after.native_item_ban) || Boolean(before.native_item_ban));
  const nativeSync = shouldSync
    ? await syncNativeItemBans({ before, after, connection })
    : { commands: [], results: [], added: [], removed: [] };
  return { config: after, before, nativeSync };
}

async function stripStaffRoles({ guildId, violator, guild, client }) {
  if (!violator?.discordId) return { attempted: false, status: 'No Discord member linked to the violator.' };
  const guildObj = guild ?? (await resolveGuild(client, guildId));
  const member = await resolveMemberFor({
    guildId,
    userId: violator.discordId,
    guild: guildObj,
    client,
  });
  if (!member) return { attempted: false, status: 'Violator is not in the Discord server.' };
  const settings = getGuildSettings(guildId);
  const access = settings.access ?? {};
  const configured = new Set(
    [
      ...(settings.staff?.coOwnerRoleIds ?? []),
      ...(access.headAdminRoleIds ?? []),
      ...(access.adminRoleIds ?? []),
      ...(access.modRoleIds ?? []),
      ...(access.supportRoleIds ?? []),
      ...(access.staffRoleIds ?? []),
      ...(access.restrictedRoleIds ?? []),
    ].map(String),
  );
  const cache = member.roles?.cache;
  if (configured.size === 0 && cache?.size) {
    for (const [id, role] of cache) {
      if (role?.name && STAFF_ROLE_PATTERN.test(role.name)) configured.add(String(id));
    }
  }
  if (configured.size === 0) {
    return { attempted: false, status: 'No Discord staff roles are configured.' };
  }
  const present = cache ? [...configured].filter((id) => cache.has(id)) : [...configured];
  if (present.length === 0) {
    return { attempted: false, status: 'Violator holds no configured Discord staff roles.' };
  }
  try {
    if (typeof member.roles?.remove !== 'function') {
      throw new Error('Member roles cannot be changed.');
    }
    await member.roles.remove(present, 'Admin Scope: Unauthorized item/kit spawn');
    return {
      attempted: true,
      ok: true,
      status: `Removed ${present.length} Discord staff role(s).`,
      removed: present,
    };
  } catch (error) {
    return {
      attempted: true,
      ok: false,
      status: `Could not remove Discord staff roles: ${error.message}`,
      removed: [],
    };
  }
}

async function executeAdminScopeEnforcement({
  config,
  violation,
  violator,
  recipient,
  connection,
  guild,
  client,
  guildId,
  caseId,
  source,
  postSpawn,
  phase: phaseOverride = null,
  logOnly = false,
  recipientPunishable = true,
  now,
}) {
  const phase = phaseOverride ?? (postSpawn ? 'Cleared Post-Spawn' : 'Blocked Pre-Spawn');
  const targetScope = config.target_scope === 'both' ? 'both' : 'staff_only';
  if (logOnly) {
    return {
      phase,
      source,
      punishment: config.punishment_type,
      targetScope,
      recipientPunishable,
      punishmentNotes: ['Log only — staff actor could not be identified. No player was punished.'],
      punishmentStatus: [],
      inventoryCleanup: {
        mode: config.inventory_cleanup_mode,
        status: 'Skipped — staff actor unknown',
        commands: [],
        stripShortnames: violation.cleanupShortnames ?? [],
      },
      discordRoles: { attempted: false, status: 'Skipped — staff actor unknown' },
      ingameAuth: { enabled: false, status: 'Skipped — staff actor unknown', commands: [] },
      tempbansScheduled: [],
      commands: [],
      errors: [],
    };
  }
  const steps = [];
  const errors = [];
  const violatorTag = String(violator?.gamertag ?? '').trim();
  const recipientTag = String(recipient?.gamertag ?? '').trim();
  const normalizeTag = (value) => String(value ?? '').trim().toLowerCase();
  const targets = [];
  if (violatorTag) {
    targets.push({ role: 'Staff Violator', tag: violatorTag, identity: violator });
  } else {
    errors.push('Staff violator has no linked in-game gamertag/PSN ID.');
  }
  if (
    recipientPunishable &&
    targetScope === 'both' &&
    recipientTag &&
    normalizeTag(recipientTag) !== normalizeTag(violatorTag)
  ) {
    targets.push({ role: 'Recipient', tag: recipientTag, identity: recipient });
  }

  const punishmentNotes = [];
  if (!recipientPunishable && targetScope === 'both') {
    punishmentNotes.push('Recipient was not targeted because the staff actor was missing from the console line.');
  }
  const tempbanRecords = [];
  const addStep = (command, meta = {}) => {
    steps.push({ command, ...meta });
  };

  if (config.punishment_type === 'block') {
    punishmentNotes.push('Log & Block Only — no kick or ban');
  } else {
    for (const target of targets) {
      if (config.punishment_type === 'kick') {
        addStep(`kick "${target.tag}" "${ADMIN_SCOPE_KICK_MESSAGE}"`, {
          action: 'kick',
          targetRole: target.role,
          targetTag: target.tag,
        });
        punishmentNotes.push(`${target.role} kick requested (${target.tag})`);
      } else {
        addStep(`banid "${target.tag}" "${ADMIN_SCOPE_KICK_MESSAGE}"`, {
          action: config.punishment_type === 'tempban' ? 'tempban' : 'permban',
          targetRole: target.role,
          targetTag: target.tag,
        });
        punishmentNotes.push(
          `${target.role} ${config.punishment_type === 'tempban' ? 'temp-ban' : 'permanent ban'} requested (${target.tag})`,
        );
      }
    }
  }

  // Inventory cleanup happens after the spawn, using the recipient's tag.
  const cleanup = {
    mode: config.inventory_cleanup_mode,
    status: 'Not needed',
    commands: [],
    stripShortnames: violation.cleanupShortnames ?? [],
  };
  if (!postSpawn) {
    cleanup.status = 'Blocked Pre-Spawn — inventory cleanup not needed';
  } else if (config.inventory_cleanup_mode === 'off') {
    cleanup.status = 'Disabled';
  } else if (config.inventory_cleanup_mode === 'full_wipe') {
    if (!recipientPunishable) {
      cleanup.status = 'Full wipe skipped — staff actor was missing from the console line';
    } else if (recipientTag) {
      addStep(`inventory.clearinventory "${recipientTag}"`, { action: 'cleanup', cleanupMode: 'full_wipe' });
      cleanup.commands.push(`inventory.clearinventory "${recipientTag}"`);
      cleanup.status = `Full inventory wipe requested (${recipientTag})`;
    } else {
      cleanup.status = 'Full wipe skipped — recipient has no linked gamertag/PSN ID';
      errors.push(cleanup.status);
    }
  } else {
    const shortnames = normalizeAdminScopeItems(cleanup.stripShortnames);
    if (!recipientPunishable) {
      cleanup.status = 'Strip skipped — staff actor was missing from the console line';
    } else if (!recipientTag) {
      cleanup.status = 'Strip skipped — recipient has no linked gamertag/PSN ID';
    } else if (shortnames.length === 0) {
      cleanup.status = 'Strip skipped — no restricted item shortname known';
    } else {
      for (const shortname of shortnames) {
        addStep(`inventory.clearitemfromplayers "${shortname}"`, {
          action: 'cleanup',
          cleanupMode: 'item_only',
          shortname,
        });
        cleanup.commands.push(`inventory.clearitemfromplayers "${shortname}"`);
      }
      cleanup.serverWide = true;
      cleanup.status = `Server-wide strip requested for ${shortnames.join(', ')} (removes from all players)`;
    }
  }
  if (postSpawn && config.corpse_cleanup) {
    addStep('inventory.removefromcorpses', { action: 'cleanup', cleanupMode: 'corpses' });
    cleanup.commands.push('inventory.removefromcorpses');
    cleanup.corpseCleanup = true;
  }

  const ingameAuth = { enabled: Boolean(config.revoke_ingame_auth), status: 'Disabled', commands: [] };
  if (config.revoke_ingame_auth) {
    if (!violatorTag) {
      ingameAuth.status = 'Skipped — violator has no linked gamertag/PSN ID';
      errors.push(ingameAuth.status);
    } else {
      addStep(`global.removemoderator "${violatorTag}"`, { action: 'auth', targetTag: violatorTag });
      addStep(`global.removeowner "${violatorTag}"`, { action: 'auth', targetTag: violatorTag });
      ingameAuth.commands.push(`global.removemoderator "${violatorTag}"`, `global.removeowner "${violatorTag}"`);
      ingameAuth.status = `In-game staff auth revoke requested (${violatorTag})`;
    }
  }

  const persistenceNeeded = steps.some((step) => ['tempban', 'permban', 'auth'].includes(step.action));
  if (persistenceNeeded) {
    addStep('server.writecfg', { action: 'writecfg' });
  }

  const executed = [];
  for (const step of steps) {
    const result = await sendRcon(connection, step.command);
    executed.push({ ...step, ...result });
    if (!result.ok) errors.push(`${step.command}: ${result.error}`);
    if (result.ok && (step.action === 'tempban')) {
      const expiresAt = Number(now) + Math.max(1, Number(config.tempban_duration_seconds) || 86400) * 1000;
      const targetIdentity = step.targetRole === 'Recipient' ? recipient : violator;
      try {
        const row = createAdminScopeTempban({
          caseId,
          guildId,
          serverId: connection?.serverId ?? resolveAdminScopeServerId(guildId, null),
          playerId: step.targetTag,
          kobaId: targetIdentity?.kobaId ?? null,
          discordId: targetIdentity?.discordId ?? null,
          expiresAt,
          now,
        });
        tempbanRecords.push(row);
      } catch (error) {
        errors.push(`Could not schedule temp-ban unban: ${error.message}`);
      }
    }
  }
  if (cleanup.commands.length > 0) {
    const cleanupSteps = executed.filter((step) => step.action === 'cleanup');
    const okCount = cleanupSteps.filter((step) => step.ok).length;
    if (okCount === cleanupSteps.length) cleanup.status = `${cleanup.status} (RCON sent)`;
    else if (okCount > 0) cleanup.status = `${cleanup.status} (partial — ${okCount}/${cleanupSteps.length} sent)`;
    else cleanup.status = `${cleanup.status} (RCON failed)`;
  }
  if (ingameAuth.enabled && ingameAuth.commands.length > 0) {
    const authSteps = executed.filter((step) => step.action === 'auth');
    const okCount = authSteps.filter((step) => step.ok).length;
    ingameAuth.status = `${ingameAuth.status} (${okCount === authSteps.length ? 'RCON sent' : `${okCount}/${authSteps.length} sent`})`;
  }

  let discordRoles = { attempted: false, status: 'Disabled' };
  if (config.strip_staff_roles) {
    discordRoles = await stripStaffRoles({ guildId, violator, guild, client });
  }

  const punishmentStatus = executed
    .filter((step) => ['kick', 'tempban', 'permban'].includes(step.action))
    .map((step) => `${step.action === 'kick' ? 'Kick' : step.action === 'tempban' ? 'Temp-ban' : 'Permanent ban'} ${step.targetRole} ${step.targetTag}: ${step.ok ? 'RCON sent' : `failed (${step.error})`}`);
  const enforcement = {
    phase,
    source,
    punishment: config.punishment_type,
    targetScope,
    recipientPunishable,
    punishmentNotes,
    punishmentStatus,
    inventoryCleanup: cleanup,
    discordRoles,
    ingameAuth,
    tempbansScheduled: tempbanRecords.map((row) => ({
      id: row.id,
      playerId: row.player_id,
      expiresAt: row.expires_at,
    })),
    commands: executed.map((step) => ({
      command: step.command,
      action: step.action,
      targetRole: step.targetRole ?? null,
      targetTag: step.targetTag ?? null,
      ok: step.ok,
      reply: step.reply ?? '',
      error: step.error ?? null,
    })),
    errors,
  };
  return enforcement;
}

function formatIdentity(identity = {}) {
  const discord = identity.discordId
    ? `${identity.discordUsername ? `@${identity.discordUsername}` : `<@${identity.discordId}>`} (ID: ${identity.discordId})`
    : 'Unlinked';
  const consoleName = identity.gamertag
    ? `${identity.gamertag}${identity.platform ? ` (${identity.platform})` : ''}`
    : 'Unknown';
  return [
    `Discord: ${discord}`,
    `Xbox Gamertag / PSN ID: ${consoleName}`,
    `Koba Username: ${identity.kobaUsername ?? 'Unknown'}`,
    `Koba ID: ${identity.kobaId ?? 'Unknown'}`,
  ].join('\n');
}

function adminScopeSpawnEntries(violation = {}) {
  const raw = Array.isArray(violation.items) && violation.items.length > 0
    ? violation.items
    : violation.itemShortname
      ? [{ shortname: violation.itemShortname, quantity: violation.quantity ?? 1 }]
      : [];
  const merged = new Map();
  for (const entry of raw) {
    const shortname = String(entry?.shortname ?? '').trim();
    if (!shortname) continue;
    const key = shortname.toLowerCase();
    const quantity = Math.max(1, Math.trunc(Number(entry?.quantity) || 1));
    const previous = merged.get(key);
    if (previous) previous.quantity += quantity;
    else merged.set(key, { shortname, quantity });
  }
  return [...merged.values()];
}

/** Item names and counts for a public Admin Scope ban message. */
export function adminScopeSpawnText(violation = {}, { markdown = false } = {}) {
  const entries = adminScopeSpawnEntries(violation);
  const itemText = entries.length
    ? entries
        .map((entry) => {
          const name = getRustItem(entry.shortname)?.name ?? entry.shortname;
          const count = `${entry.quantity}x`;
          if (markdown) return `${count} **${name}** (\`${entry.shortname}\`)`;
          return `${count} ${name} (${entry.shortname})`;
        })
        .join(', ')
    : 'an unknown item';
  if (!violation.kitName) return itemText;
  const kit = markdown ? `kit **${violation.kitName}**` : `kit ${violation.kitName}`;
  return `${kit}: ${itemText}`;
}

/** Discord and in-game text for a staff ban caused by Admin Scope. */
export function buildAdminScopeBanMessage({
  violation = {},
  violator = {},
  punishment = 'permban',
  tempbanDurationSeconds = 86400,
  serverName = null,
} = {}) {
  const staff = String(violator.gamertag ?? violator.discordUsername ?? '').trim() || 'Unknown staff';
  const duration = formatTempbanDuration(tempbanDurationSeconds);
  const action = punishment === 'tempban' ? `temporarily banned (${duration})` : 'permanently banned';
  const serverDiscord = serverName ? ` on **${serverName}**` : '';
  const discord = truncate(
    `**Admin Scope** — **${staff}** was ${action}${serverDiscord} for spawning ${adminScopeSpawnText(violation, { markdown: true })}.`,
    2000,
  );
  const ingame = `[Admin Scope] ${staff} was ${action} for spawning ${adminScopeSpawnText(violation)}.`
    .replaceAll('"', "'")
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
  return { discord, ingame };
}

/** Example messages shown in the Admin Scope panel preview. */
export function adminScopeBanMessagePreview(config = {}) {
  const shortname = config.restricted_items?.[0] ?? 'rocket.launcher';
  if (!['tempban', 'permban'].includes(config.punishment_type)) {
    const label = ADMIN_SCOPE_PUNISHMENT_LABELS[config.punishment_type] ?? 'Log & Block Only';
    const text = `Preview only — no ban message is sent while punishment is ${label}. Choose Temp-Ban or Permanent Ban to send this message.`;
    return { discord: text, ingame: text, shortname };
  }
  const violation = {
    violationType: 'item',
    itemShortname: shortname,
    items: [{ shortname, quantity: 2 }],
    cleanupShortnames: [shortname],
    quantity: 2,
  };
  return {
    ...buildAdminScopeBanMessage({
      violation,
      violator: { gamertag: 'ExampleAdmin' },
      punishment: config.punishment_type,
      tempbanDurationSeconds: config.tempban_duration_seconds ?? 86400,
    }),
    shortname,
  };
}

function violationTriggerText({ violation, source, phase }) {
  const parts = [];
  if (violation.kitName) {
    const contents = (violation.items ?? [])
      .map((entry) => `\`${entry.shortname}\` ×${entry.quantity}`)
      .join(', ');
    parts.push(`Kit: **${violation.kitName}**${contents ? ` (restricted contents: ${contents})` : ''}`);
  } else {
    const items = violation.items?.length
      ? violation.items.map((entry) => `\`${entry.shortname}\` ×${entry.quantity}`).join(', ')
      : `\`${violation.itemShortname ?? 'unknown'}\``;
    parts.push(`Restricted Item(s): ${items}`);
  }
  parts.push(`Source: **${source}**`);
  parts.push(`Detection: **${phase}**`);
  return parts.join('\n');
}

export function buildAdminScopeAuditEmbed({
  caseId,
  brandName = null,
  serverName = 'Rust Server',
  violation = {},
  source = 'AstroBot Command',
  phase = 'Blocked Pre-Spawn',
  violator = {},
  recipient = {},
  enforcement = {},
  now = Date.now(),
  ownerId = null,
  dmFailure = null,
  isTest = false,
} = {}) {
  const unix = Math.floor(Number(now) / 1000);
  const fields = [
    { name: 'Brand Name', value: truncate(String(brandName ?? 'AstroBot'), 1024), inline: true },
    { name: 'Server Name', value: truncate(String(serverName ?? 'Rust Server'), 1024), inline: true },
    { name: 'Timestamp', value: `<t:${unix}:F>`, inline: true },
    {
      name: 'Violation Trigger',
      value: truncate(violationTriggerText({ violation, source, phase }), 1024),
      inline: false,
    },
    { name: 'Staff Violator', value: truncate(formatIdentity(violator), 1024), inline: false },
    { name: 'Recipient Player', value: truncate(formatIdentity(recipient), 1024), inline: false },
    {
      name: 'Enforcement Taken',
      value: truncate(
        [
          `Status: **${enforcement.phase ?? phase}**`,
          `Punishment: **${ADMIN_SCOPE_PUNISHMENT_LABELS[enforcement.punishment] ?? enforcement.punishment ?? 'Unknown'}**`,
          enforcement.punishmentStatus?.length ? enforcement.punishmentStatus.join('\n') : null,
          `Inventory cleanup: ${enforcement.inventoryCleanup?.status ?? 'Unknown'}`,
          `Discord roles: ${enforcement.discordRoles?.status ?? 'Disabled'}`,
          `In-game auth: ${enforcement.ingameAuth?.status ?? 'Disabled'}`,
          enforcement.announcement
            ? `Ban message: Discord ${enforcement.announcement.discord?.sent ? 'sent' : enforcement.announcement.discord?.enabled ? 'failed' : 'OFF'}, in-game ${enforcement.announcement.ingame?.sent ? 'sent' : enforcement.announcement.ingame?.enabled ? 'failed' : 'OFF'}`
            : null,
          enforcement.errors?.length ? `Errors: ${enforcement.errors.join('; ')}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        1024,
      ),
      inline: false,
    },
  ];
  if (dmFailure && ownerId) {
    fields.push({
      name: 'Owner DM Alert',
      value: truncate(`Could not DM <@${ownerId}>: ${dmFailure}. The owner could not be reached by DM.`, 1024),
      inline: false,
    });
  }
  const mentionLine =
    dmFailure && ownerId
      ? `\n<@${ownerId}> — the owner DM failed (${truncate(String(dmFailure), 180)}). Please check this alert.`
      : '';
  return buildEmbed({
    title: `${isTest ? 'Admin Scope Test Alert' : 'Admin Scope Violation'} · ${caseId}`,
    color: COLORS.danger ?? COLORS.warning,
    description: truncate(
      `${isTest ? 'This is a simulated Admin Scope alert to test channel and owner DM permissions.' : 'Admin Scope detected an unauthorized restricted item or kit action.'}${mentionLine}`,
      4096,
    ),
    fields,
    footer: `Admin Scope · Case ${caseId}`,
  });
}

async function sendOwnerDm(client, ownerId, embed) {
  if (!client || !ownerId) {
    return { attempted: false, sent: false, error: 'No Server Owner Discord ID is available.' };
  }
  try {
    let user = client.users?.cache?.get?.(String(ownerId));
    if (!user && typeof client.users?.fetch === 'function') {
      user = await client.users.fetch(String(ownerId));
    }
    if (!user) throw new Error('Owner Discord user was not found.');
    await user.send({ embeds: [embed] });
    return { attempted: true, sent: true, error: null, code: null, dmClosed: false };
  } catch (error) {
    const code = error?.code ?? null;
    const message = error?.message ?? String(error);
    return {
      attempted: true,
      sent: false,
      error: message,
      code,
      dmClosed: code === 50007 || /50007|cannot send messages to this user/i.test(message),
    };
  }
}

async function resolveLogChannel(client, guildId, channelId) {
  if (!channelId) return { channel: null, error: 'No log channel configured.' };
  const guild = await resolveGuild(client, guildId);
  if (!guild) return { channel: null, error: 'Discord server not found.' };
  const cached = guild.channels?.cache?.get?.(String(channelId));
  const channel =
    cached ??
    (typeof guild.channels?.fetch === 'function'
      ? await guild.channels.fetch(String(channelId)).catch(() => null)
      : null);
  if (!channel) return { channel: null, error: 'Configured Admin Scope log channel was not found.' };
  if (typeof channel.isTextBased === 'function' && !channel.isTextBased()) {
    return { channel: null, error: 'Configured Admin Scope log channel is not text-based.' };
  }
  return { channel, error: null };
}

async function sendAdminScopeAudit({
  config,
  guildId,
  serverId,
  client,
  guild = null,
  ownerId,
  serverName,
  caseId,
  violation,
  source,
  phase,
  violator,
  recipient,
  enforcement,
  now,
  attemptDm,
  isTest = false,
}) {
  const brandName = getBrandName();
  const baseEmbed = buildAdminScopeAuditEmbed({
    caseId,
    brandName,
    serverName,
    violation,
    source,
    phase,
    violator,
    recipient,
    enforcement,
    now,
    isTest,
  });
  const dm = attemptDm
    ? await sendOwnerDm(client, ownerId, baseEmbed)
    : { attempted: false, sent: false, error: null, code: null, dmClosed: false };
  const dmFailure = dm.attempted && !dm.sent ? dm.error ?? 'DM delivery failed' : null;
  const logEmbed =
    dmFailure && ownerId
      ? buildAdminScopeAuditEmbed({
          caseId,
          brandName,
          serverName,
          violation,
          source,
          phase,
          violator,
          recipient,
          enforcement,
          now,
          ownerId,
          dmFailure,
          isTest,
        })
      : baseEmbed;

  const { channel, error: channelError } = await resolveLogChannel(client, guildId, config.log_channel_id);
  let logChannelSent = false;
  let logSendError = channelError;
  if (channel) {
    try {
      await channel.send({
        embeds: [logEmbed],
        allowedMentions: dmFailure && ownerId ? { users: [String(ownerId)] } : { parse: [] },
      });
      logChannelSent = true;
      logSendError = null;
    } catch (error) {
      logSendError = error?.message ?? String(error);
    }
  }
  return {
    dm,
    logChannelSent,
    logSendError,
    mentionOwner: Boolean(dmFailure && ownerId),
    ownerId: ownerId ?? null,
  };
}

async function sendAdminScopeBanAnnouncements({
  config,
  guildId,
  client,
  connection,
  serverName,
  violation,
  violator,
  enforcement,
}) {
  const staffBan = enforcement.commands?.find(
    (entry) =>
      entry.targetRole === 'Staff Violator' &&
      ['tempban', 'permban'].includes(entry.action) &&
      entry.ok,
  );
  const discordEnabled = Boolean(config.discord_ban_message);
  const ingameEnabled = Boolean(config.ingame_ban_message);
  if (!staffBan || (!discordEnabled && !ingameEnabled)) return null;

  const messages = buildAdminScopeBanMessage({
    violation,
    violator,
    punishment: staffBan.action,
    tempbanDurationSeconds: config.tempban_duration_seconds,
    serverName,
  });
  const announcement = {
    discord: { enabled: discordEnabled, attempted: false, sent: false, error: null },
    ingame: {
      enabled: ingameEnabled,
      attempted: false,
      sent: false,
      command: null,
      reply: '',
      error: null,
    },
  };

  if (discordEnabled) {
    const { channel, error } = await resolveLogChannel(client, guildId, config.log_channel_id);
    if (!channel) {
      announcement.discord.error = error;
    } else {
      announcement.discord.attempted = true;
      try {
        await channel.send({
          content: messages.discord,
          allowedMentions: { parse: [] },
        });
        announcement.discord.sent = true;
      } catch (sendError) {
        announcement.discord.error = sendError?.message ?? String(sendError);
      }
    }
  }

  if (ingameEnabled) {
    const command = messages.ingame ? `global.say ${messages.ingame.replaceAll('"', "'")}` : null;
    announcement.ingame.command = command;
    if (!command) {
      announcement.ingame.error = 'In-game ban message is empty.';
    } else {
      announcement.ingame.attempted = true;
      const sent = await sendRcon(connection, command);
      announcement.ingame.sent = sent.ok;
      announcement.ingame.reply = sent.reply ?? '';
      announcement.ingame.error = sent.ok ? null : sent.error;
    }
  }

  if (discordEnabled && !announcement.discord.sent) {
    enforcement.errors.push(`Discord ban message: ${announcement.discord.error ?? 'not sent'}`);
  }
  if (ingameEnabled && !announcement.ingame.sent) {
    enforcement.errors.push(`In-game ban message: ${announcement.ingame.error ?? 'not sent'}`);
  }
  return announcement;
}

/**
 * Records one violation, runs the configured enforcement and sends the audit
 * embed to the log channel and Server Owner.
 */
export async function recordAdminScopeViolation({
  config,
  guildId,
  serverId = null,
  connection = null,
  client = null,
  guild = null,
  ownerId = null,
  violation,
  source = 'AstroBot Command',
  postSpawn = false,
  phase: phaseOverride = null,
  logOnly = false,
  recipientPunishable = true,
  violator,
  recipient,
  rawLine = null,
  now = Date.now(),
}) {
  const activeClient = client ?? runtime.client ?? null;
  const resolvedServerId = serverId ?? connection?.serverId ?? resolveAdminScopeServerId(guildId, null);
  const caseId = makeAdminScopeCaseId(now);
  const phase = phaseOverride ?? (postSpawn ? 'Cleared Post-Spawn' : 'Blocked Pre-Spawn');
  const guildObj = guild ?? (await resolveGuild(activeClient, guildId));
  const settings = getGuildSettings(guildId);
  const serverLabel =
    settings.serverName ||
    (connection?.label ?? null) ||
    (await resolveGuild(activeClient, guildId))?.name ||
    guildObj?.name ||
    'Rust Server';
  const resolvedOwnerId =
    ownerId ??
    (await resolveAdminScopeOwnerId({ guild: guildObj, client: activeClient, guildId })) ??
    null;
  const enforcement = await executeAdminScopeEnforcement({
    config,
    violation,
    violator,
    recipient,
    connection,
    guild: guildObj,
    client: activeClient,
    guildId,
    caseId,
    source,
    postSpawn,
    phase,
    logOnly,
    recipientPunishable,
    now,
  });
  const announcement = await sendAdminScopeBanAnnouncements({
    config,
    guildId,
    client: activeClient,
    connection,
    serverName: serverLabel,
    violation,
    violator,
    enforcement,
  });
  if (announcement) {
    enforcement.announcement = announcement;
    if (announcement.ingame?.command) {
      enforcement.commands.push({
        command: announcement.ingame.command,
        action: 'announcement',
        ok: announcement.ingame.sent,
        reply: announcement.ingame.reply ?? '',
        error: announcement.ingame.error ?? null,
      });
    }
  }
  const audit = await sendAdminScopeAudit({
    config,
    guildId,
    serverId: resolvedServerId,
    client: activeClient,
    guild: guildObj,
    ownerId: resolvedOwnerId,
    serverName: serverLabel,
    caseId,
    violation,
    source,
    phase,
    violator,
    recipient,
    enforcement,
    now,
    attemptDm: Boolean(config.dm_owner),
  });
  const logEntry = insertAdminScopeLog({
    case_id: caseId,
    guild_id: guildId,
    server_id: resolvedServerId,
    violation_type: violation.violationType ?? 'item',
    item_shortname: violation.itemShortname ?? violation.items?.[0]?.shortname ?? null,
    kit_name: violation.kitName ?? null,
    quantity: violation.quantity ?? violation.items?.[0]?.quantity ?? 0,
    source,
    detection_phase: phase,
    blocked_pre_spawn: !postSpawn,
    staff_violator: violator,
    recipient,
    enforcement,
    raw_line: rawLine,
    created_at: now,
  });
  return { caseId, log: logEntry, enforcement, audit, config, violation, violator, recipient };
}

/* ------------------------------------------------------------------ */
/* AstroBot command interception                                      */
/* ------------------------------------------------------------------ */

/**
 * Intercepts an AstroBot item give, spawn or kit redemption/gift before any
 * RCON command is sent. Non-owner staff are blocked when the content matches
 * the Admin Scope blacklist or Smart Kit Guard.
 */
export async function interceptAstroBotAdminScope({
  guildId,
  serverId = null,
  actorId = null,
  actorMember = null,
  actorGamertag = null,
  actorGrants = null,
  actorIsOwner = null,
  actorIsStaff = null,
  guild = null,
  client = null,
  kind = 'item',
  shortname = null,
  quantity = 1,
  kitName = null,
  kit = null,
  recipientId = null,
  recipientGamertag = null,
  recipientMember = null,
  connection = null,
  source = 'AstroBot Command',
  skip = false,
  settings = null,
  violation: precomputedViolation = null,
  now = Date.now(),
} = {}) {
  if (skip || !guildId) return { blocked: false, skipped: true };
  if (!actorId) return { blocked: false, skipped: true };
  const effectiveActorId = actorId;
  const actor = await resolveAdminScopeActor({
    guildId,
    userId: effectiveActorId,
    member: actorMember,
    guild,
    client,
    actorGrants,
    actorIsOwner,
    actorIsStaff,
  });
  if (actor.isOwner) return { blocked: false, ownerBypass: true };
  if (!actor.isStaff) return { blocked: false, notStaff: true };

  const resolvedConnection = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  const config = getAdminScopeConfig(
    guildId,
    serverId ?? resolvedConnection?.serverId ?? null,
  );
  if (!config.enabled) return { blocked: false, disabled: true };
  const resolvedSettings = settings ?? getGuildSettings(guildId);
  const violation = precomputedViolation ?? evaluateAdminScopeViolation(config, {
    kind,
    shortname,
    quantity,
    kitName: kitName ?? kit?.name ?? null,
    kit,
    settings: resolvedSettings,
    guildId,
  });
  if (!violation.restricted) return { blocked: false };

  const violator = await resolveAdminScopeIdentity({
    guildId,
    userId: effectiveActorId,
    gamertag: actorGamertag,
    member: actor.member,
    guild: actor.guild,
    client,
  });
  const targetUserId = recipientId ?? effectiveActorId;
  const recipient = await resolveAdminScopeIdentity({
    guildId,
    userId: targetUserId,
    gamertag: recipientGamertag ?? (String(targetUserId) === String(effectiveActorId) ? actorGamertag : null),
    member: recipientMember ?? (String(targetUserId) === String(effectiveActorId) ? actor.member : null),
    guild: actor.guild,
    client,
  });
  const result = await recordAdminScopeViolation({
    config,
    guildId,
    serverId: serverId ?? resolvedConnection?.serverId ?? null,
    connection: resolvedConnection,
    client,
    guild: actor.guild,
    ownerId: await resolveAdminScopeOwnerId({ guild: actor.guild, client, guildId }),
    violation,
    source,
    postSpawn: false,
    violator,
    recipient,
    now,
  });
  return { blocked: true, ...result };
}

/** Tokenizer for one RCON command, keeping quoted arguments together. */
function rconCommandTokens(command) {
  const text = String(command ?? '').trim().replace(/^\/+/, '');
  const tokens = [];
  let current = '';
  let quote = null;
  for (const char of text) {
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += char;
  }
  if (current) tokens.push(current);
  return tokens;
}

/** Parses an RCON item or kit delivery command so the guard can inspect it. */
export function parseRconDeliveryCommand(command) {
  const tokens = rconCommandTokens(command);
  if (tokens.length === 0) return null;
  const name = tokens[0].toLowerCase().replace(/^(?:global|server)\./, '');
  if (name === 'kit') {
    const action = String(tokens[1] ?? '').toLowerCase();
    if (!['givetoplayer', 'give', 'giveto', 'giveplayer'].includes(action)) return null;
    return {
      kind: 'kit',
      command: String(command).trim(),
      candidates: tokens.slice(2),
      recipientGamertag: tokens[3] ?? null,
      quantity: 1,
    };
  }
  if (!name.startsWith('inventory.give') && !name.startsWith('spawnitem')) return null;
  const args = tokens.slice(1);
  const quantityToken = [...args].reverse().find((token) => /^\d+$/.test(token));
  const playerFirst =
    name === 'inventory.giveto' ||
    name.startsWith('inventory.giveto') ||
    name.startsWith('inventory.giveplayer') ||
    name.startsWith('spawnitemtoplayer') ||
    (name.startsWith('inventory.giveitem') && args.length >= 3);
  return {
    kind: 'item',
    command: String(command).trim(),
    candidates: args,
    recipientGamertag: playerFirst ? tokens[1] ?? null : null,
    quantity: Math.max(1, Math.trunc(Number(quantityToken) || 1)),
  };
}

/** Finds the first restricted item or kit delivery command in a batch. */
function findRestrictedRconDelivery(config, { guildId = null, commands = [], settings = null } = {}) {
  const restrictedItems = new Set(normalizeAdminScopeItems(config.restricted_items));
  const restrictedKits = new Set(normalizeAdminScopeItems(config.restricted_kits));
  const resolvedSettings = settings ?? (guildId ? getGuildSettings(guildId) : null);
  for (const command of commands) {
    const parsed = parseRconDeliveryCommand(command);
    if (!parsed) continue;
    if (parsed.kind === 'kit') {
      for (const token of parsed.candidates) {
        const key = String(token ?? '').trim().toLowerCase();
        if (!key) continue;
        let kitName = restrictedKits.has(key) ? String(token).trim() : null;
        if (!kitName) {
          const kitCheck = evaluateKitRestriction(config, {
            kitName: String(token).trim(),
            settings: resolvedSettings,
            guildId,
          });
          if (kitCheck.restricted) kitName = kitCheck.kitName;
        }
        if (!kitName) continue;
        const violation = evaluateAdminScopeViolation(config, {
          kind: 'kit',
          kitName,
          settings: resolvedSettings,
          guildId,
        });
        if (!violation.restricted) continue;
        const matchedName = String(violation.kitName ?? kitName);
        const parsedRecipient = String(parsed.recipientGamertag ?? '').trim();
        const recipientGamertag =
          parsedRecipient && parsedRecipient.toLowerCase() !== matchedName.toLowerCase() && !/^\d+$/.test(parsedRecipient)
            ? parsedRecipient
            : parsed.candidates.find(
                (candidate) =>
                  String(candidate).toLowerCase() !== matchedName.toLowerCase() && !/^\d+$/.test(String(candidate)),
              ) ?? null;
        return {
          kind: 'kit',
          kitName: matchedName,
          quantity: 1,
          recipientGamertag,
          violation,
        };
      }
      continue;
    }
    const match = parsed.candidates.find((token) => restrictedItems.has(String(token).toLowerCase()));
    if (!match) continue;
    const shortname = String(match).toLowerCase();
    const violation = evaluateAdminScopeViolation(config, {
      kind: 'item',
      shortname,
      quantity: parsed.quantity,
    });
    const parsedRecipient = String(parsed.recipientGamertag ?? '').trim();
    const otherTokens = parsed.candidates.filter((token) => {
      const lower = String(token).toLowerCase();
      return lower && lower !== shortname && !restrictedItems.has(lower) && !/^\d+$/.test(lower);
    });
    const recipientGamertag =
      parsedRecipient && otherTokens.includes(parsedRecipient) ? parsedRecipient : otherTokens[0] ?? null;
    return {
      kind: 'item',
      shortname,
      quantity: parsed.quantity,
      recipientGamertag,
      violation,
    };
  }
  return null;
}

/**
 * Blocks restricted item or kit deliveries sent through `/rcon` by non-owner
 * staff, using the same Admin Scope enforcement and audit path as commands.
 * `blockAllNonOwner` is used by event deliveries: only the server owner can
 * bypass, and unknown or non-staff actors are blocked and logged without a ban.
 */
export async function interceptRconAdminScope({
  guildId,
  connection = null,
  commands = [],
  actorId = null,
  actorMember = null,
  actorGamertag = null,
  actorGrants = null,
  actorIsOwner = null,
  actorIsStaff = null,
  guild = null,
  client = null,
  source = 'AstroBot RCON',
  blockAllNonOwner = false,
  now = Date.now(),
} = {}) {
  if (!guildId || !Array.isArray(commands) || commands.length === 0) {
    return { blocked: false, skipped: true };
  }
  let actor = null;
  if (actorId) {
    actor = await resolveAdminScopeActor({
      guildId,
      userId: actorId,
      member: actorMember,
      guild,
      client,
      actorGrants,
      actorIsOwner,
      actorIsStaff,
    });
    if (actor.isOwner) return { blocked: false, ownerBypass: true };
    if (!actor.isStaff && !blockAllNonOwner) return { blocked: false, notStaff: true };
  } else if (!blockAllNonOwner) {
    return { blocked: false, skipped: true };
  }

  const resolvedConnection = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  const config = getAdminScopeConfig(guildId, resolvedConnection?.serverId ?? null);
  if (!config.enabled) return { blocked: false, disabled: true };

  const delivery = findRestrictedRconDelivery(config, { guildId, commands });
  if (!delivery) return { blocked: false };

  if (!actor || !actor.isStaff) {
    const activeClient = client ?? runtime.client ?? null;
    const guildObj = actor?.guild ?? guild ?? (await resolveGuild(activeClient, guildId));
    const ownerId = await resolveAdminScopeOwnerId({ guild: guildObj, client: activeClient, guildId });
    const violator = actorId
      ? await resolveAdminScopeIdentity({
          guildId,
          userId: actorId,
          gamertag: actorGamertag,
          member: actor?.member ?? null,
          guild: guildObj,
          client: activeClient,
        })
      : await resolveAdminScopeIdentity({ guildId, client: activeClient });
    if (!actorId) violator.unknownActor = true;
    const recipient = await resolveAdminScopeIdentity({
      guildId,
      gamertag: delivery.recipientGamertag,
      client: activeClient,
    });
    const result = await recordAdminScopeViolation({
      config,
      guildId,
      serverId: resolvedConnection?.serverId ?? null,
      connection: resolvedConnection,
      client: activeClient,
      guild: guildObj,
      ownerId,
      violation: delivery.violation,
      source,
      postSpawn: false,
      phase: actorId ? 'Logged Only — Actor Not Staff' : 'Logged Only — Staff Actor Unknown',
      logOnly: true,
      recipientPunishable: false,
      violator,
      recipient,
      now,
    });
    return {
      blocked: true,
      unknownActor: !actorId,
      nonStaffActor: Boolean(actorId),
      violation: delivery.violation,
      recipientGamertag: delivery.recipientGamertag,
      ...result,
    };
  }

  return interceptAstroBotAdminScope({
    guildId,
    actorId,
    actorMember,
    actorGamertag,
    actorGrants,
    actorIsOwner,
    actorIsStaff,
    guild,
    client,
    connection: resolvedConnection,
    kind: delivery.kind,
    shortname: delivery.shortname ?? null,
    kitName: delivery.kitName ?? null,
    quantity: delivery.quantity,
    recipientGamertag: delivery.recipientGamertag,
    source,
    violation: delivery.violation,
    now,
  });
}

/** Shared kind, target and case text for Admin Scope block messages. */
export function adminScopeBlockSummary(scope) {
  return {
    kind: scope?.violation?.violationType === 'kit' ? 'kit' : 'item',
    target: scope?.violation?.kitName ?? scope?.violation?.itemShortname ?? 'restricted',
    caseNote: scope?.caseId ? ` Case ${scope.caseId}.` : '',
  };
}

/** Builds the shared one-line block text for /rcon cards and errors. */
export function adminScopeBlockDescription(scope) {
  const { kind, target, caseNote } = adminScopeBlockSummary(scope);
  return `Unauthorized restricted ${kind} (${target}).${caseNote} No commands were sent.`;
}

/* ------------------------------------------------------------------ */
/* WebRCON in-game Admin Menu detection                               */
/* ------------------------------------------------------------------ */

export function parseGlobalPlayersReply(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return [];
  const names = [];
  let nameColumn = -1;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.includes(';')) {
      const columns = line.split(';').map((column) => column.trim());
      if (nameColumn === -1) {
        const header = columns.findIndex((column) => column.toLowerCase() === 'name');
        if (header >= 0) {
          nameColumn = header;
          continue;
        }
      }
      if (nameColumn >= 0 && columns[nameColumn]) {
        const name = columns[nameColumn];
        if (name.toLowerCase() !== 'name') names.push(name);
      }
      continue;
    }
    for (const match of line.matchAll(/"(?:displayname|name|username)"\s*:\s*"([^"]+)"/gi)) {
      names.push(match[1]);
    }
  }
  return [...new Set(names.map((name) => String(name).trim()).filter(Boolean))];
}

export function parseGlobalUsersReply(reply) {
  const text = String(reply ?? '').trim();
  if (!text) return [];
  const names = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^\d+\s*users?$/i.test(line)) continue;
    if (/^<slot:/i.test(line)) continue;
    const quoted = [...line.matchAll(/"([^"]+)"/g)]
      .map((match) => match[1].trim())
      .filter((name) => name && name.toLowerCase() !== 'name');
    if (quoted.length > 0) {
      names.push(...quoted);
      continue;
    }
    const pair = /^[^:]+:\s*['"]?([^'"]+?)['"]?$/.exec(line);
    if (pair?.[1] && pair[1].trim().toLowerCase() !== 'name') {
      names.push(pair[1].trim());
    }
  }
  return [...new Set(names)];
}

async function requestConsoleReply(connection, command, timeoutMs = 4000) {
  if (!connection || connection.connected === false) return null;
  try {
    if (typeof connection.request === 'function') {
      const reply = await connection.request(command, timeoutMs);
      return reply == null ? null : String(reply);
    }
    if (typeof connection.send === 'function') {
      const reply = await connection.send(command);
      return reply == null ? null : String(reply);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Finds the only active non-owner staff member from the console player lists.
 * If none or several staff are online, the caller must fall back to log-only.
 */
async function resolveActiveConsoleStaff({
  guildId,
  connection,
  rconManager = null,
  client = null,
  recipientTag = null,
  ownerId = null,
}) {
  const [playersReply, usersReply] = await Promise.all([
    requestConsoleReply(connection, 'global.players'),
    requestConsoleReply(connection, 'global.users'),
  ]);
  const online = new Map();
  const add = (name) => {
    const clean = String(name ?? '').trim();
    if (!clean) return;
    online.set(clean.toLowerCase(), clean);
  };
  for (const name of parseGlobalPlayersReply(playersReply)) add(name);
  for (const name of parseGlobalUsersReply(usersReply)) add(name);
  if (online.size === 0) {
    for (const name of rconManager?.onlinePlayers?.(guildId) ?? []) add(name);
  }

  const recipient = String(recipientTag ?? '').trim().toLowerCase();
  const ownerTag = ownerId ? String(getLink(guildId, ownerId)?.gamertag ?? '').trim().toLowerCase() : '';
  const ownerOnline = Boolean(ownerTag && online.has(ownerTag));
  const links = listLinks(guildId);
  const linksByTag = new Map(
    links
      .map((link) => [String(link.gamertag ?? '').trim().toLowerCase(), link])
      .filter(([tag]) => Boolean(tag)),
  );
  const candidates = new Map();
  for (const [key] of online) {
    if (!key || key === recipient || key === ownerTag) continue;
    const link = linksByTag.get(key);
    if (!link) continue;
    const actor = await resolveAdminScopeActor({ guildId, userId: link.user_id, client });
    if (actor.isOwner || !actor.isStaff) continue;
    const identity = await resolveAdminScopeIdentity({
      guildId,
      userId: link.user_id,
      gamertag: link.gamertag,
      member: actor.member,
      guild: actor.guild,
      client,
    });
    candidates.set(key, { tag: link.gamertag, identity });
  }
  const list = [...candidates.values()];
  const actor = !ownerOnline && list.length === 1 ? list[0] : null;
  return {
    onlineNames: [...online.values()],
    candidates: list,
    ownerOnline,
    actor,
    reason:
      ownerOnline
        ? 'Owner is online; staff actor is ambiguous'
        : list.length === 1
          ? 'Matched one active staff member'
          : list.length > 1
            ? 'Several active staff members matched; actor is ambiguous'
            : 'No linked active staff member matched',
  };
}

async function resolveConsoleOwnerTag({ client, guild, guildId }) {
  const guildObj = guild ?? (await resolveGuild(client, guildId));
  const ownerId = await resolveAdminScopeOwnerId({ guild: guildObj, client, guildId });
  if (!ownerId) return null;
  return getLink(guildId, ownerId)?.gamertag ?? null;
}

/** Processes a parsed `admin_spawn` console line from the WebRCON stream. */
export async function handleAdminScopeConsoleEvent({
  connection,
  event,
  client = runtime.client,
  rconManager = runtime.rconManager,
}) {
  const guildId = event?.guildId ?? connection?.guildId ?? null;
  const serverId = event?.serverId ?? connection?.serverId ?? null;
  if (!guildId || !event?.item) return { handled: false };
  const config = getAdminScopeConfig(guildId, serverId);
  if (!config.enabled) return { handled: false, disabled: true };
  const shortname = matchRestrictedItem(config, event.item);
  if (!shortname) return { handled: false, notRestricted: true };

  const actorName = String(event.actor ?? '').trim();
  const targetName = String(event.target ?? '').trim();
  if (!targetName && !actorName) return { handled: false };
  const ownerTag = await resolveConsoleOwnerTag({ client, guildId });
  const isOwner = Boolean(
    actorName && ownerTag && actorName.toLowerCase() === ownerTag.toLowerCase(),
  );
  if (isOwner) return { handled: false, ownerBypass: true };

  const recipientTag = targetName || actorName;
  let violatorTag = actorName || null;
  let violatorIdentity = null;
  let unknownActor = false;
  let staffLookup = null;
  if (!violatorTag) {
    const guildObj = await resolveGuild(client, guildId);
    const ownerId = await resolveAdminScopeOwnerId({ guild: guildObj, client, guildId });
    staffLookup = await resolveActiveConsoleStaff({
      guildId,
      connection,
      rconManager,
      client,
      recipientTag,
      ownerId,
    });
    if (staffLookup.actor) {
      violatorTag = staffLookup.actor.tag;
      violatorIdentity = staffLookup.actor.identity;
    } else {
      unknownActor = true;
    }
  }

  const amount = Math.max(1, Math.trunc(Number(event.amount) || 1));
  const violation = {
    restricted: true,
    violationType: 'item',
    itemShortname: shortname,
    items: [{ shortname, quantity: amount }],
    cleanupShortnames: [shortname],
    quantity: amount,
  };
  const activePlayers = new Set([
    ...(rconManager?.onlinePlayers?.(guildId) ?? []),
    ...(staffLookup?.onlineNames ?? []),
  ].map((name) => String(name).toLowerCase()));
  const violator = violatorTag
    ? (violatorIdentity ?? await resolveAdminScopeIdentity({ guildId, gamertag: violatorTag, client }))
    : await resolveAdminScopeIdentity({ guildId, client });
  if (unknownActor) violator.unknownActor = true;
  const recipient = await resolveAdminScopeIdentity({
    guildId,
    gamertag: recipientTag,
    client,
  });
  if (activePlayers.size > 0) {
    if (violatorTag) violator.online = activePlayers.has(violatorTag.toLowerCase());
    if (recipientTag) recipient.online = activePlayers.has(recipientTag.toLowerCase());
  }
  const ownerId = await resolveAdminScopeOwnerId({
    guild: client?.guilds?.cache?.get?.(String(guildId)) ?? null,
    client,
    guildId,
  });
  const result = await recordAdminScopeViolation({
    config,
    guildId,
    serverId,
    connection,
    client,
    ownerId,
    violation,
    source: 'In-Game Admin Menu',
    postSpawn: true,
    phase: unknownActor ? 'Logged Only — Staff Actor Unknown' : undefined,
    logOnly: unknownActor,
    recipientPunishable: Boolean(actorName),
    violator,
    recipient,
    rawLine: event.raw ?? null,
    now: event.at ?? Date.now(),
  });
  return {
    handled: true,
    actorIdentified: Boolean(violatorTag),
    unknownActor,
    staffLookup,
    ...result,
  };
}

/* ------------------------------------------------------------------ */
/* Temp-ban auto-unban scheduler                                      */
/* ------------------------------------------------------------------ */

export async function processDueAdminScopeTempbans({
  now = Date.now(),
  rconManager = runtime.rconManager,
  connectionFor = null,
} = {}) {
  const rows = dueAdminScopeTempbans(now);
  const results = [];
  for (const row of rows) {
    let connection = null;
    if (typeof connectionFor === 'function') {
      connection = connectionFor(row);
    } else if (rconManager?.connections instanceof Map) {
      for (const candidate of rconManager.connections.values()) {
        if (candidate.guildId === row.guild_id && candidate.serverId === row.server_id && candidate.connected !== false) {
          connection = candidate;
          break;
        }
      }
    }
    connection ??= rconManager?.connectionFor?.(row.guild_id) ?? null;
    const unban = await sendRcon(connection, `unban "${row.player_id}"`);
    let persisted = false;
    let writeError = null;
    if (unban.ok) {
      const write = await sendRcon(connection, 'server.writecfg');
      persisted = write.ok;
      writeError = write.ok ? null : write.error;
    }
    if (unban.ok && persisted) {
      markAdminScopeTempbanUnbanned(row.id, now);
    }
    results.push({
      id: row.id,
      guildId: row.guild_id,
      serverId: row.server_id,
      playerId: row.player_id,
      unbanned: unban.ok && persisted,
      error: unban.ok ? writeError : unban.error,
    });
  }
  return results;
}

/* ------------------------------------------------------------------ */
/* Simulated test alert                                               */
/* ------------------------------------------------------------------ */

export async function testAdminScopeAlert({
  guildId,
  client = runtime.client,
  ownerId = null,
  serverId = null,
  connection = null,
  now = Date.now(),
} = {}) {
  const resolvedConnection = connection ?? runtime.rconManager?.connectionFor?.(guildId) ?? null;
  const resolvedServerId = serverId ?? resolvedConnection?.serverId ?? resolveAdminScopeServerId(guildId, null);
  const config = getAdminScopeConfig(guildId, resolvedServerId);
  const guildObj = await resolveGuild(client, guildId);
  const resolvedOwnerId = ownerId ?? (await resolveAdminScopeOwnerId({ guild: guildObj, client, guildId }));
  const settings = getGuildSettings(guildId);
  const serverName =
    settings.serverName || resolvedConnection?.label || guildObj?.name || 'Rust Server';
  const caseId = makeAdminScopeCaseId(now);
  const violator = {
    discordId: '100000000000000001',
    discordUsername: 'TestStaff',
    gamertag: 'TestStaffGT',
    platform: 'xbox',
    kobaUsername: 'TestStaffGT',
    kobaId: 'console:TestStaffGT',
  };
  const testViolation = {
    violationType: 'item',
    itemShortname: config.restricted_items[0] ?? 'rocket.launcher',
    items: [{ shortname: config.restricted_items[0] ?? 'rocket.launcher', quantity: 1 }],
    kitName: null,
    cleanupShortnames: [config.restricted_items[0] ?? 'rocket.launcher'],
    quantity: 1,
  };
  const enforcement = {
    phase: 'Blocked Pre-Spawn',
    source: 'AstroBot Command',
    punishment: config.punishment_type,
    targetScope: config.target_scope,
    punishmentNotes: ['Simulated test alert — no RCON command was sent.'],
    punishmentStatus: [],
    inventoryCleanup: { mode: config.inventory_cleanup_mode, status: 'Simulated — no inventory changed' },
    discordRoles: { status: config.strip_staff_roles ? 'Simulated — no role changed' : 'Disabled' },
    ingameAuth: { status: config.revoke_ingame_auth ? 'Simulated — no auth changed' : 'Disabled' },
    commands: [],
    errors: [],
  };
  const testRecipient = {
    discordId: '100000000000000002',
    discordUsername: 'TestRecipient',
    gamertag: 'TestRecipientGT',
    platform: 'xbox',
    kobaUsername: 'TestRecipientGT',
    kobaId: 'console:TestRecipientGT',
  };
  const audit = await sendAdminScopeAudit({
    config,
    guildId,
    serverId: resolvedServerId,
    client,
    guild: guildObj,
    ownerId: resolvedOwnerId,
    serverName,
    caseId,
    violation: testViolation,
    source: 'AstroBot Command',
    phase: 'Blocked Pre-Spawn',
    violator,
    recipient: testRecipient,
    enforcement,
    now,
    attemptDm: true,
    isTest: true,
  });
  return { caseId, config, ...audit };
}

/** Builds the panel summary text used by the Admin Scope panel embed. */
export function adminScopeSummary(config) {
  return {
    status: config.enabled ? 'ON' : 'OFF',
    restrictedItems: config.restricted_items.length ? config.restricted_items.join(', ') : 'None',
    restrictedKits: config.restricted_kits.length ? config.restricted_kits.join(', ') : 'None',
    smartKitGuard: config.smart_kit_guard ? 'ON' : 'OFF',
    punishment: `${ADMIN_SCOPE_PUNISHMENT_LABELS[config.punishment_type] ?? config.punishment_type}${
      config.punishment_type === 'tempban' ? ` (${formatTempbanDuration(config.tempban_duration_seconds)})` : ''
    }`,
    target: ADMIN_SCOPE_TARGET_LABELS[config.target_scope] ?? config.target_scope,
    cleanup: ADMIN_SCOPE_CLEANUP_LABELS[config.inventory_cleanup_mode] ?? config.inventory_cleanup_mode,
    logChannel: config.log_channel_id ? `<#${config.log_channel_id}>` : 'Not set',
    dmOwner: config.dm_owner ? 'ON' : 'OFF',
    stripRoles: config.strip_staff_roles ? 'ON' : 'OFF',
    revokeAuth: config.revoke_ingame_auth ? 'ON' : 'OFF',
    nativeBanSync: config.native_item_ban ? 'ON' : 'OFF',
    corpseCleanup: config.corpse_cleanup ? 'ON' : 'OFF',
    discordBanMessage: config.discord_ban_message ? 'ON' : 'OFF',
    ingameBanMessage: config.ingame_ban_message ? 'ON' : 'OFF',
  };
}
