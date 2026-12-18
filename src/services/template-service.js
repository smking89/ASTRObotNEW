import { ChannelType, OverwriteType, PermissionFlagsBits } from 'discord.js';
import { ValidationError } from '../core/errors.js';
import { env } from '../config/env.js';
import {
  CUSTOMER_CATEGORY_NAMES,
  CUSTOMER_CHANNEL_NAMES,
  KIT_ROLE_NAMES,
  OFFICIAL_ONLY_CHANNELS,
  OFFICIAL_STAFF_ROLES,
  STAFF_ROLE_NAMES,
} from '../config/server-templates.js';
import { statsChannelBase } from './stats-channels.js';
import { splitStructureIconPrefix, stripStructureIcon, withStructureIcon } from '../ui/structure-icons.js';
import { getStatsChannelName, listStatsChannelNames } from '../db/repositories/player-stats.js';
import { listTickets } from '../db/repositories/tickets.js';

/** The label a counts-only stats channel kept in the database, or ''. */
function savedStatsBase(channelId) {
  try {
    return getStatsChannelName(channelId)?.base ?? '';
  } catch {
    return '';
  }
}

/** Template channel identity. configKey separates channels with the same display name. */
function templateChannelKey(entry) {
  return keyOf(entry?.configKey || entry?.name);
}

/** Channel name used to match a template entry, including a saved stats label. */
const channelNameKey = (channel) => keyOf(statsChannelBase(channel.name) || savedStatsBase(channel.id));

/** Saved setting id for the two same-name killfeed boards, when present. */
function settingChannelId(entry, settings) {
  if (entry?.configKey === 'global-killfeed') return settings?.channels?.globalKillfeed ?? null;
  if (entry?.configKey === 'killfeed') return settings?.channels?.killfeed ?? null;
  return null;
}
import { ensurePreviewIndex } from './preview-service.js';
import { ensureUpdateIntro } from './changelog-service.js';
import { getGuildSettings, patchGuildSetting } from '../db/repositories/guilds.js';
import { getPath } from '../utils/object.js';
import { normalizeStructureName } from './template-builder.js';
import { deployTemplatePanels, planTemplatePanels } from './panel-deploy.js';
import { captureRoleBackup, restoreRoleBackup } from './role-backup-service.js';
import {
  claimTemplateRollback,
  clearTemplateRollbackStart,
  getTemplateRollback,
  markTemplateRollbackUsed,
  ROLLBACK_CLAIM_MS,
  saveTemplateRollback,
} from '../db/repositories/template-rollbacks.js';
import { createLogger } from '../core/logger.js';
import { runWithIcons } from '../ui/icons.js';
import { ensureGuildIcons } from './icon-upload.js';

/**
 * Server templates are additive snapshots. Capturing records role names,
 * categories, channels, role and member permission overwrites, staff roles and kits.
 * Applying creates missing structure and reuses anything that already matches
 * after Discord's name sanitisation; it removes old emoji prefixes from matched
 * names and prune mode removes extra structure. Duplicate template entries are skipped.
 */

const CLONED_CHANNEL_TYPES = new Set([
  ChannelType.GuildText,
  ChannelType.GuildVoice,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildForum,
]);

const keyOf = (value) => normalizeStructureName(value);

const BOLD_UPPER = new Map(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter, index) => [letter, String.fromCodePoint(0x1d400 + index)]),
);

const THIN_UPPER = new Map(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter, index) => [letter, String.fromCodePoint(0x1d5a0 + index)]),
);
const THIN_LOWER = new Map(
  [...'abcdefghijklmnopqrstuvwxyz'].map((letter, index) => [letter, String.fromCodePoint(0x1d5ba + index)]),
);
const THIN_DIGITS = new Map(
  [...'0123456789'].map((digit, index) => [digit, String.fromCodePoint(0x1d7e2 + index)]),
);

/**
 * Category headings use Unicode mathematical bold. Discord has no markdown in
 * channel names, and normalizeStructureName() NFKD-folds these back to ASCII,
 * so a bold heading still matches the same template entry. An icon prefix is
 * kept untouched so its custom emoji markup stays valid.
 */
export function boldCategoryName(name) {
  const { prefix, text } = splitStructureIconPrefix(name);
  return `${prefix}${text.replace(/[A-Za-z]/g, (letter) => BOLD_UPPER.get(letter.toUpperCase()) ?? letter)}`;
}

/**
 * Channel names use Unicode mathematical sans-serif, which Discord shows as
 * a thin font. Icon and emoji prefixes and punctuation stay unchanged.
 */
export function thinChannelName(name) {
  const { prefix, text } = splitStructureIconPrefix(name);
  return `${prefix}${text.replace(/[A-Za-z0-9]/g, (char) => {
    if (THIN_DIGITS.has(char)) return THIN_DIGITS.get(char);
    if (THIN_UPPER.has(char)) return THIN_UPPER.get(char);
    return THIN_LOWER.get(char) ?? char;
  })}`;
}

function keepDecorPrefix(_original, next) {
  return stripStructureIcon(next);
}

/** The clean display name for a template category. */
function categoryDisplayName(entry) {
  const plain = stripStructureIcon(entry?.name);
  return withStructureIcon(boldCategoryName(plain)).slice(0, 100);
}

/** The clean display name for a template channel. */
function channelDisplayName(entry) {
  const plain = stripStructureIcon(entry?.name);
  return withStructureIcon(thinChannelName(plain)).slice(0, 100);
}

/** Keeps a matched category or channel name clean and without old prefixes. */
async function syncStructureName(channel, next, reason, errors) {
  if (!channel || typeof channel.setName !== 'function') return false;
  // Live stats channels keep their count-only name; the stats loop owns it.
  if (savedStatsBase(channel.id)) return false;
  if (!next || next === channel.name) return false;
  try {
    await channel.setName(next, reason);
    channel.name = next;
    return true;
  } catch (error) {
    errors.push(`rename ${channel.name}: ${error.message}`);
    return false;
  }
}

export async function captureGuildTemplate(guild) {
  if (!guild) throw new ValidationError('This command must be used inside a server.');

  const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
  const roleById = new Map([...roles.values()].map((role) => [role.id, role]));
  const categoryById = new Map(
    [...channels.values()]
      .filter((channel) => channel.type === ChannelType.GuildCategory)
      .map((channel) => [channel.id, channel]),
  );

  const categories = [...channels.values()]
    .filter((channel) => channel.type === ChannelType.GuildCategory)
    .sort((a, b) => a.position - b.position)
    .map((channel) => ({
      name: stripStructureIcon(channel.name),
      position: channel.position,
      overwrites: serializeOverwrites(channel, roleById, guild.id),
    }));

  const settings = getGuildSettings(guild.id) ?? {};
  const killfeedConfigKeys = new Map(
    [
      ['killfeed', settings.channels?.killfeed],
      ['global-killfeed', settings.channels?.globalKillfeed],
    ]
      .filter(([, id]) => id)
      .map(([key, id]) => [String(id), key]),
  );
  const serializedChannels = [...channels.values()]
    .filter((channel) => CLONED_CHANNEL_TYPES.has(channel.type))
    .sort((a, b) => a.position - b.position)
    .map((channel) => {
      const parent = channel.parentId ? categoryById.get(channel.parentId) : null;
      const configKey = killfeedConfigKeys.get(String(channel.id));
      return {
        name: stripStructureIcon(channel.name),
        type: channel.type,
        ...(configKey ? { configKey } : {}),
        position: channel.position,
        parentName: parent ? stripStructureIcon(parent.name) : null,
        topic: 'topic' in channel ? channel.topic ?? null : null,
        nsfw: 'nsfw' in channel ? Boolean(channel.nsfw) : false,
        rateLimitPerUser: 'rateLimitPerUser' in channel ? Number(channel.rateLimitPerUser ?? 0) : 0,
        bitrate: 'bitrate' in channel ? Number(channel.bitrate ?? 0) : null,
        userLimit: 'userLimit' in channel ? Number(channel.userLimit ?? 0) : null,
        overwrites: serializeOverwrites(channel, roleById, guild.id),
      };
    });

  const serializedRoles = [...roles.values()]
    .filter((role) => role.id !== guild.id && !role.managed)
    .sort((a, b) => a.position - b.position)
    .map((role) => ({
      name: role.name,
      color: role.color,
      hoist: role.hoist,
      mentionable: role.mentionable,
      permissions: role.permissions.bitfield.toString(),
      position: role.position,
    }));

  const staffRoleIds = new Set(settings.access?.staffRoleIds ?? []);
  const staffRoles = [...roles.values()]
    .filter((entry) => staffRoleIds.has(entry.id))
    .map((entry) => entry.name);

  const kits = (settings.misc?.kits ?? []).map((kit) => {
    const { roleId, ...rest } = kit;
    const roleName = roleId ? roleById.get(roleId)?.name : null;
    return { ...rest, ...(roleName ? { roleName } : {}) };
  });

  const namesFor = (ids) =>
    (Array.isArray(ids) ? ids : ids ? [ids] : [])
      .map((id) => roleById.get(String(id))?.name)
      .filter(Boolean);
  const dialARideRoles = {
    ridersList: namesFor(settings.dialARide?.ridersList),
    pilotsList: namesFor(settings.dialARide?.pilotsList),
    driversList: namesFor(settings.dialARide?.driversList),
  };
  const featureRoles = Object.fromEntries(
    Object.entries(settings.access?.featureRoles ?? {}).map(([key, ids]) => [key, namesFor(ids)]),
  );
  const teleportRoles = {
    tpHomeRoleIds: namesFor(settings.teleports?.tpHomeRoleIds),
    teamTpRoleIds: namesFor(settings.teleports?.teamTpRoleIds),
    teamSummonRoleIds: namesFor(settings.teleports?.teamSummonRoleIds),
  };

  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    guildName: guild.name,
    roles: serializedRoles,
    categories,
    channels: serializedChannels,
    kits,
    staffRoles,
    dialARideRoles,
    featureRoles,
    teleportRoles,
  };
}

/** Sections an admin can include or exclude before a template is applied. */
export const TEMPLATE_SECTIONS = Object.freeze([
  { id: 'roles', code: 'r', label: 'Base roles', description: 'Admin, Moderator, Staff, Member and other layout roles.' },
  { id: 'staffRoles', code: 's', label: 'Staff roles', description: 'Server Owner, Server Admin, Server Moderator and official staff roles.' },
  { id: 'kitRoles', code: 'k', label: 'Kit roles', description: 'FreeKit, FreeKit2 and EliteKit1-44 access roles.' },
  { id: 'categories', code: 'c', label: 'Categories', description: 'Category folders for the layout.' },
  { id: 'channels', code: 'h', label: 'Channels', description: 'Text, voice and announcement channels.' },
  { id: 'panels', code: 'p', label: 'Panels', description: 'Ticket, shop, LFG and the other panel messages.' },
  { id: 'kits', code: 't', label: 'Shop kits', description: 'Kit products registered in the shop.' },
]);

const ALL_SECTION_IDS = TEMPLATE_SECTIONS.map((entry) => entry.id);

/** `rskchpt`-style encoding keeps the confirm button custom id short. */
export function encodeTemplateSections(ids) {
  const wanted = new Set(Array.isArray(ids) && ids.length > 0 ? ids : ALL_SECTION_IDS);
  return TEMPLATE_SECTIONS.filter((entry) => wanted.has(entry.id))
    .map((entry) => entry.code)
    .join('');
}

export function decodeTemplateSections(code) {
  const text = String(code ?? '').trim();
  if (!text) return [...ALL_SECTION_IDS];
  const wanted = new Set(TEMPLATE_SECTIONS.filter((entry) => text.includes(entry.code)).map((entry) => entry.id));
  return wanted.size > 0 ? [...wanted] : [...ALL_SECTION_IDS];
}

/** Role settings from a template entry, or null when the role already matches. */
function roleDiff(role, entry) {
  const next = {
    color: Number(entry.color) || 0,
    hoist: Boolean(entry.hoist),
    mentionable: Boolean(entry.mentionable),
    permissions: BigInt(entry.permissions ?? 0),
  };
  const changed =
    Number(role.color) !== next.color ||
    Boolean(role.hoist) !== next.hoist ||
    Boolean(role.mentionable) !== next.mentionable ||
    BigInt(role.permissions?.bitfield ?? 0) !== next.permissions;
  return changed ? next : null;
}

const kitRoleKeys = new Set(KIT_ROLE_NAMES.map(keyOf));
const staffRoleKeys = new Set(STAFF_ROLE_NAMES.map(keyOf));

/**
 * Keeps only the sections the admin ticked. Channels always keep their
 * categories, because a channel without its parent cannot be created.
 */
export function filterTemplateParts(template, parts) {
  const chosen = new Set(Array.isArray(parts) && parts.length > 0 ? parts : ALL_SECTION_IDS);
  const roles = (template.roles ?? []).filter((entry) => {
    const key = keyOf(entry.name);
    if (kitRoleKeys.has(key)) return chosen.has('kitRoles');
    if (staffRoleKeys.has(key)) return chosen.has('staffRoles') || chosen.has('roles');
    return chosen.has('roles');
  });

  return {
    ...template,
    roles,
    categories: chosen.has('categories') || chosen.has('channels') ? template.categories ?? [] : [],
    channels: chosen.has('channels') ? template.channels ?? [] : [],
    panels: chosen.has('panels') ? template.panels ?? [] : [],
    kits: chosen.has('kits') ? template.kits ?? [] : [],
    staffRoles: chosen.has('staffRoles') ? template.staffRoles ?? [] : [],
    dialARideRoles: chosen.has('roles') ? template.dialARideRoles ?? {} : {},
    featureRoles: chosen.has('roles') ? template.featureRoles ?? {} : {},
    teleportRoles: chosen.has('roles') ? template.teleportRoles ?? {} : {},
  };
}

/**
 * Deletes every channel, category and role the bot is allowed to remove, so a
 * confirmed apply replaces the layout instead of adding to it.
 *
 * @everyone, managed (bot/integration) roles and roles above the bot stay: the
 * bot cannot delete them, and removing its own role would cut the apply short.
 */
export async function wipeGuildStructure(guild, { reason = 'Template reinstall' } = {}) {
  if (!guild?.id) throw new ValidationError('This command must be used inside a server.');
  const me = guild.members?.me ?? (await guild.members.fetch(guild.client.user.id));
  const highest = Number(me?.roles?.highest?.position ?? 0);
  const errors = [];
  let channelsDeleted = 0;
  let rolesDeleted = 0;
  let skipped = 0;

  const channels = [...(await guild.channels.fetch()).values()];
  const ordered = [
    ...channels.filter((channel) => channel.type !== ChannelType.GuildCategory),
    ...channels.filter((channel) => channel.type === ChannelType.GuildCategory),
  ];
  for (const channel of ordered) {
    try {
      await channel.delete(reason);
      channelsDeleted += 1;
    } catch (error) {
      errors.push(`delete #${channel.name}: ${error.message}`);
    }
  }

  const roles = [...(await guild.roles.fetch()).values()];
  for (const entry of roles) {
    if (entry.id === guild.id || entry.managed) continue;
    if (Number(entry.position) >= highest) {
      skipped += 1;
      continue;
    }
    try {
      await entry.delete(reason);
      rolesDeleted += 1;
    } catch (error) {
      errors.push(`delete role ${entry.name}: ${error.message}`);
    }
  }

  return { channelsDeleted, rolesDeleted, skipped, errors };
}

const customerChannelKeys = new Map(Object.entries(CUSTOMER_CHANNEL_NAMES).map(([name, next]) => [keyOf(name), next]));
const customerCategoryKeys = new Map(Object.entries(CUSTOMER_CATEGORY_NAMES).map(([name, next]) => [keyOf(name), next]));
const officialOnlyChannelKeys = new Set(OFFICIAL_ONLY_CHANNELS.map(keyOf));

/**
 * Turns an official layout into a customer layout. The invite, bot update and
 * preview channels belong to the official guild only. Branded channel and
 * category names become neutral names, panels that lived in a dropped channel
 * are dropped, and a category left with no channel is removed.
 */
export function customerLayout(template) {
  const channels = (template.channels ?? [])
    .filter((entry) => !officialOnlyChannelKeys.has(keyOf(entry.name)))
    .map((entry) => {
      let next = entry;
      const channelName = customerChannelKeys.get(keyOf(entry.name));
      if (channelName) next = { ...next, name: keepDecorPrefix(entry.name, channelName) };
      // A renamed category must keep its children: the parent name is a link.
      const parentName = next.parentName ? customerCategoryKeys.get(keyOf(next.parentName)) : null;
      if (parentName) next = { ...next, parentName: keepDecorPrefix(next.parentName, parentName) };
      return next;
    });
  const parents = new Set(channels.map((entry) => keyOf(entry.parentName)));
  const categories = (template.categories ?? [])
    .filter((entry) => parents.has(keyOf(customerCategoryKeys.get(keyOf(entry.name)) ?? entry.name)))
    .map((entry) => {
      const next = customerCategoryKeys.get(keyOf(entry.name));
      return next ? { ...entry, name: keepDecorPrefix(entry.name, next) } : entry;
    });
  const panels = (template.panels ?? [])
    .filter((entry) => String(entry?.type ?? '').toLowerCase() !== 'bot-previews')
    .filter((entry) => !officialOnlyChannelKeys.has(keyOf(entry.channelName)))
    .map((entry) => {
      const next = customerChannelKeys.get(keyOf(entry.channelName));
      return next ? { ...entry, channelName: keepDecorPrefix(entry.channelName, next) } : entry;
    });

  return { ...template, channels, categories, panels };
}

const applyLocks = new Map();

export async function applyGuildTemplate(guild, template, options = {}) {
  if (!guild?.id) return applyGuildTemplateUnlocked(guild, template, options);

  // Serialize applies per guild. Two clicks or a repair racing an apply would
  // otherwise both snapshot the same empty structure and create every channel
  // twice.
  const previous = applyLocks.get(guild.id) ?? Promise.resolve();
  // Panel cards built during an apply use this guild's uploaded icon set.
  const apply = () => runWithIcons(guild.id, () => applyGuildTemplateUnlocked(guild, template, options));
  const run = previous.then(apply, apply);
  const guarded = run.catch(() => {});
  applyLocks.set(guild.id, guarded);
  return run.finally(() => {
    if (applyLocks.get(guild.id) === guarded) applyLocks.delete(guild.id);
  });
}

async function applyGuildTemplateUnlocked(
  guild,
  template,
  { actorId = null, parts = null, wipe = false, prune = false, captureRollback = true } = {},
) {
  if (!guild) throw new ValidationError('This command must be used inside a server.');
  if (!template || typeof template !== 'object') throw new ValidationError('That template is unreadable.');
  const pruneStructure =
    Boolean(prune) &&
    !wipe &&
    (!Array.isArray(parts) || (parts.includes('channels') && parts.includes('categories')));

  const me = guild.members.me ?? (await guild.members.fetch(guild.client.user.id));
  const canManageChannels = me?.permissions?.has?.(PermissionFlagsBits.ManageChannels);
  const canManageRoles = me?.permissions?.has?.(PermissionFlagsBits.ManageRoles);
  if (!canManageChannels || !canManageRoles) {
    throw new ValidationError('I need **Manage Channels** and **Manage Roles** to apply a template.');
  }

  template = filterTemplateParts(template, parts);
  let roleBackup = null;
  let roleRestore = null;
  let wiped = null;
  let rollback = null;
  const errors = [];

  if (wipe || pruneStructure) {
    // Capture the layout first, so staff can undo the apply for 24 hours.
    if (captureRollback) {
      // Abort before the change when the undo copy cannot be written: a layout
      // with no way back is worse than a failed apply.
      try {
        const previous = await captureGuildTemplate(guild);
        rollback = saveTemplateRollback({
          guildId: guild.id,
          name: template.name ?? 'Previous layout',
          payload: previous,
          createdBy: actorId,
        });
      } catch (error) {
        throw new ValidationError(`I could not save the undo copy, so the server was not changed. ${error.message}`);
      }
    }
  }

  if (wipe) {
    // Capture first: if the backup cannot be written, abort while every role
    // assignment is still intact instead of wiping and hoping.
    roleBackup = await captureRoleBackup(guild, { actorId, templateName: template.name ?? null });
    wiped = await wipeGuildStructure(guild, { reason: `Template reinstall${actorId ? ` by ${actorId}` : ''}` });
    errors.push(...(wiped?.errors ?? []));
  }

  const [channels, roles] = await Promise.all([guild.channels.fetch(), guild.roles.fetch()]);
  const roleMap = new Map([[keyOf('@everyone'), guild.id]]);
  const roleKeys = new Set([keyOf('@everyone')]);
  const officialGuild = Boolean(env.discord.officialGuildId) && guild.id === env.discord.officialGuildId;
  // A customer server gets its own layout: no invite, update or preview
  // channels, and no AstroBot name on its channels or categories.
  if (!officialGuild) template = customerLayout(template);
  // Official AstroBot staff roles belong to the developer guild only. Plan and
  // membership roles are part of every customer layout.
  const officialOnlyKeys = new Set(OFFICIAL_STAFF_ROLES.map(keyOf));
  const categoryMap = new Map();
  const categoryKeys = new Set();
  // Live stats channels keep only the counts in their name, so the label comes
  // from the saved row. Without it a template apply would add a second board.
  const channelKeys = new Set([...channels.values()].map((channel) => `${channel.type}:${channelNameKey(channel)}`));
  const channelIds = new Map();
  const matchedExistingChannels = new Set();
  let rolesCreated = 0;
  let rolesUpdated = 0;
  let categoriesCreated = 0;
  let categoriesRenamed = 0;
  let channelsCreated = 0;
  let channelsRenamed = 0;
  let prunedChannels = 0;
  let prunedCategories = 0;
  let skipped = 0;
  const reason = `Server template${actorId ? ` applied by ${actorId}` : ''}`;

  // Create lowest-priority roles first. Discord puts each new role at the
  // bottom, so reversed order leaves the owner and staff roles on top.
  for (const entry of [...(template.roles ?? [])].reverse()) {
    const key = keyOf(entry.name);
    if (!key || key === keyOf('@everyone') || roleKeys.has(key)) continue;
    roleKeys.add(key);

    // Official staff roles never leave the developer guild.
    if (!officialGuild && officialOnlyKeys.has(key)) {
      skipped += 1;
      continue;
    }

    const existing = [...roles.values()].find((role) => !role.managed && keyOf(role.name) === key);
    if (existing) {
      roleMap.set(key, existing.id);
      // Keep an existing role in step with the template: colour, hoist,
      // mention and permissions. Roles above the bot fail and stay as they are.
      const next = roleDiff(existing, entry);
      if (!next) continue;
      try {
        await existing.edit({
          colors: { primaryColor: next.color },
          hoist: next.hoist,
          mentionable: next.mentionable,
          permissions: next.permissions,
          reason: `${reason} (role update)`,
        });
        rolesUpdated += 1;
      } catch (error) {
        errors.push(`role ${entry.name} update: ${error.message}`);
      }
      continue;
    }

    try {
      const role = await guild.roles.create({
        name: entry.name,
        color: Number(entry.color) || 0,
        hoist: Boolean(entry.hoist),
        mentionable: Boolean(entry.mentionable),
        permissions: BigInt(entry.permissions ?? 0),
        reason,
      });
      roleMap.set(key, role.id);
      rolesCreated += 1;
    } catch (error) {
      errors.push(`role ${entry.name}: ${error.message}`);
    }
  }

  // The layout roles now exist again; put members back into the roles they had
  // before the wipe, matched by name (and recreate any held role the template
  // did not rebuild).
  if (roleBackup) {
    try {
      roleRestore = await restoreRoleBackup(guild, roleBackup.id, {
        reason: `Template role restore${actorId ? ` by ${actorId}` : ''}`,
      });
      errors.push(...roleRestore.errors);
    } catch (error) {
      errors.push(`role restore: ${error.message}`);
    }
  }

  for (const entry of template.categories ?? []) {
    const key = keyOf(entry.name);
    if (!key || categoryKeys.has(key)) continue;
    categoryKeys.add(key);

    const existing = channels.find((channel) => channel.type === ChannelType.GuildCategory && keyOf(channel.name) === key);
    if (existing) {
      categoryMap.set(key, existing.id);
      if (await syncStructureName(existing, categoryDisplayName(entry), reason, errors)) categoriesRenamed += 1;
      continue;
    }

    try {
      const resolved = resolveOverwrites(entry.overwrites, roleMap, guild.id);
      const category = await guild.channels.create({
        name: categoryDisplayName(entry),
        type: ChannelType.GuildCategory,
        permissionOverwrites: resolved.filter((overwrite) => overwrite.type === OverwriteType.Role),
        reason,
      });
      await applyMemberOverwrites(category, resolved, { reason, label: entry.name, errors });
      categoryMap.set(key, category.id);
      categoriesCreated += 1;
    } catch (error) {
      errors.push(`category ${entry.name}: ${error.message}`);
    }
  }

  // Keep the category order of the layout: Server, Global, Support, Staff.
  const orderedCategoryIds = (template.categories ?? [])
    .map((entry) => categoryMap.get(keyOf(entry.name)))
    .filter(Boolean);
  for (let position = 0; position < orderedCategoryIds.length; position += 1) {
    const category = guild.channels?.cache?.get?.(orderedCategoryIds[position]) ?? channels.get?.(orderedCategoryIds[position]);
    if (typeof category?.setPosition !== 'function' || category.position === position) continue;
    try {
      await category.setPosition(position);
    } catch (error) {
      errors.push(`category order ${category.name}: ${error.message}`);
    }
  }

  for (const entry of template.channels ?? []) {
    const key = templateChannelKey(entry);
    const nameKey = keyOf(entry.name);
    if (!key || !nameKey) continue;

    const parentKey = entry.parentName ? keyOf(entry.parentName) : null;
    const parentId = parentKey ? categoryMap.get(parentKey) ?? null : null;
    if (parentKey && !parentId) {
      skipped += 1;
      errors.push(`channel ${entry.name}: category ${entry.parentName} is missing`);
      continue;
    }

    const structuralKey = `${entry.type}:${key}`;
    const existing = channels.find(
      (channel) => !matchedExistingChannels.has(channel.id) && channelMatchesEntry(channel, entry),
    );
    if (existing) {
      matchedExistingChannels.add(existing.id);
      channelKeys.add(structuralKey);
      if (!channelIds.has(key)) channelIds.set(key, existing.id);
      if (await syncStructureName(existing, channelDisplayName(entry), reason, errors)) channelsRenamed += 1;
      skipped += 1;
      continue;
    }
    if (channelKeys.has(structuralKey)) {
      skipped += 1;
      continue;
    }

    // Announcement channels need the guild's NEWS feature. Community servers
    // that never enabled it reject type 5, so fall back to a text channel with
    // the same name instead of losing the channel entirely.
    const canAnnounce = Boolean(guild.features?.has?.('NEWS'));
    const createType = entry.type === ChannelType.GuildAnnouncement && !canAnnounce ? ChannelType.GuildText : entry.type;

    const resolved = resolveOverwrites(entry.overwrites, roleMap, guild.id);
    const options = {
      name: channelDisplayName(entry),
      type: createType,
      permissionOverwrites: resolved.filter((overwrite) => overwrite.type === OverwriteType.Role),
      reason,
    };
    if (parentId) options.parent = parentId;
    if (entry.type === ChannelType.GuildVoice) {
      if (entry.bitrate) options.bitrate = Number(entry.bitrate);
      if (entry.userLimit) options.userLimit = Number(entry.userLimit);
    } else if (entry.type === ChannelType.GuildText || entry.type === ChannelType.GuildAnnouncement || entry.type === ChannelType.GuildForum) {
      if (entry.topic) options.topic = String(entry.topic).slice(0, 1024);
      if (entry.nsfw) options.nsfw = true;
      if (entry.rateLimitPerUser) options.rateLimitPerUser = Number(entry.rateLimitPerUser);
    }

    try {
      const created = await guild.channels.create(options);
      await applyMemberOverwrites(created, resolved, { reason, label: entry.name, errors });
      channelKeys.add(structuralKey);
      if (created?.id) {
        matchedExistingChannels.add(created.id);
        if (!channelIds.has(key)) channelIds.set(key, created.id);
      }
      channelsCreated += 1;
    } catch (error) {
      errors.push(`channel ${entry.name}: ${error.message}`);
    }
  }

  // Prune mode updates a live server: keep matching channels and their
  // messages, move them to the new category, then remove extra channels and
  // empty categories that are not part of the layout.
  let pruneKept = [];
  if (pruneStructure) {
    const movedChannels = new Set();
    let pruneSettings = {};
    try {
      pruneSettings = getGuildSettings(guild.id) ?? {};
    } catch {
      pruneSettings = {};
    }
    for (const entry of template.channels ?? []) {
      const key = templateChannelKey(entry);
      const parentKey = entry.parentName ? keyOf(entry.parentName) : null;
      const targetParentId = parentKey ? categoryMap.get(parentKey) ?? null : null;
      if (!key || !targetParentId) continue;
      // Same-name killfeed boards are told apart by their saved setting id.
      const preferredId = settingChannelId(entry, pruneSettings);
      const existing =
        (preferredId &&
          channels.find(
            (channel) =>
              String(channel.id) === String(preferredId) &&
              !movedChannels.has(channel.id) &&
              channelMatchesEntry(channel, entry),
          )) ||
        channels.find((channel) => !movedChannels.has(channel.id) && channelMatchesEntry(channel, entry));
      if (!existing) continue;
      movedChannels.add(existing.id);
      if (await syncStructureName(existing, channelDisplayName(entry), reason, errors)) channelsRenamed += 1;
      if (existing.parentId === targetParentId) continue;
      try {
        await existing.setParent(targetParentId, { lockPermissions: false, reason });
      } catch (error) {
        errors.push(`move channel ${entry.name}: ${error.message}`);
      }
    }

    const prune = collectTemplatePrune(guild, template);
    pruneKept = prune.kept;
    for (const channel of prune.channels) {
      try {
        await channel.delete(reason);
        prunedChannels += 1;
      } catch (error) {
        errors.push(`prune channel ${channel.name}: ${error.message}`);
      }
    }
    for (const category of prune.categories) {
      try {
        const hasChildren = [...(guild.channels?.cache?.values?.() ?? [])].some(
          (channel) => channel.id !== category.id && channel.parentId === category.id,
        );
        if (hasChildren) {
          pruneKept.push(category.name);
          continue;
        }
        await category.delete(reason);
        prunedCategories += 1;
      } catch (error) {
        errors.push(`prune category ${category.name}: ${error.message}`);
      }
    }
  }

  // Template channels that deny posting stay read-only when an apply reuses
  // an existing channel. Rewrite the policy overwrites so old or hand-made
  // channels cannot keep open posting permissions.
  const readOnlyEntries = (template.channels ?? []).filter((entry) => {
    const everyone = (entry.overwrites ?? []).find(
      (overwrite) => overwrite.type === 'role' && keyOf(overwrite.name) === keyOf('@everyone'),
    );
    try {
      return Boolean(everyone) && (BigInt(everyone.deny ?? 0) & PermissionFlagsBits.SendMessages) === PermissionFlagsBits.SendMessages;
    } catch {
      return false;
    }
  });
  for (const entry of readOnlyEntries) {
    const key = templateChannelKey(entry);
    const channelId = channelIds.get(key);
    const channel = (channelId && (guild.channels?.cache?.get?.(channelId) ?? channels.get?.(channelId))) ?? null;
    if (!channel || typeof channel.permissionOverwrites?.edit !== 'function') continue;
    for (const overwrite of resolveOverwrites(entry.overwrites, roleMap, guild.id)) {
      if (overwrite.type !== OverwriteType.Role) continue;
      await channel.permissionOverwrites
        .edit(overwrite.id, { allow: overwrite.allow, deny: overwrite.deny }, { reason })
        .catch((error) => {
          errors.push(`read-only permissions ${entry.name}: ${error.message}`);
        });
    }
  }

  // Support panels are read-only. Keep the applier's own access so it can post
  // and repair the support cards on a fresh apply.
  if (me) {
    const botAllow = {
      ViewChannel: true,
      SendMessages: true,
      ReadMessageHistory: true,
      AttachFiles: true,
      EmbedLinks: true,
      ManageMessages: true,
    };
    const supportEntries = [
      ...(template.categories ?? []).filter((entry) => /support|tickets?/i.test(String(entry.name ?? ''))),
      ...(template.channels ?? []).filter((entry) => /support|tickets?/i.test(String(entry.name ?? ''))),
    ];
    for (const entry of supportEntries) {
      const channel = channels.find((candidate) => keyOf(candidate.name) === keyOf(entry.name));
      if (!channel) continue;

      // Repair an existing support channel as well as a freshly created one.
      // The apply is additive, so only the support policy is written here.
      for (const overwrite of resolveOverwrites(entry.overwrites, roleMap, guild.id)) {
        await channel.permissionOverwrites
          .edit(
            overwrite.id,
            {
              ...(overwrite.allow ? { allow: BigInt(overwrite.allow) } : {}),
              ...(overwrite.deny ? { deny: BigInt(overwrite.deny) } : {}),
            },
            { reason },
          )
          .catch((error) => {
            errors.push(`support permissions ${entry.name}: ${error.message}`);
          });
      }

      await channel.permissionOverwrites.edit(me.id, botAllow).catch((error) => {
        errors.push(`bot access ${entry.name}: ${error.message}`);
      });
    }
  }

  // Staff roles and kits are settings, not channel structure. Merge them so an
  // apply never removes a role or kit an owner already configured.
  let staffMerged = 0;
  let kitsAdded = 0;
  try {
    const settings = getGuildSettings(guild.id) ?? {};
    const staffIds = (template.staffRoles ?? [])
      .map((name) => roleMap.get(keyOf(name)))
      .filter(Boolean);

    if (staffIds.length > 0) {
      const current = settings.access?.staffRoleIds ?? [];
      const merged = [...new Set([...current, ...staffIds])];
      if (merged.length !== current.length) {
        patchGuildSetting(guild.id, 'access.staffRoleIds', merged, { actorId });
        staffMerged = staffIds.filter((id) => !current.includes(id)).length;
      }
    }

    const mapRoleNames = (names) =>
      [...new Set((Array.isArray(names) ? names : []).map((name) => roleMap.get(keyOf(name))).filter(Boolean))];
    const mergeRoleList = (path, names) => {
      const ids = mapRoleNames(names);
      if (ids.length === 0) return;
      const current = getPath(settings, path);
      if (Array.isArray(current)) {
        const merged = [...new Set([...current, ...ids])];
        if (merged.length !== current.length) patchGuildSetting(guild.id, path, merged, { actorId });
        return;
      }
      if (current && ids.includes(String(current))) return;
      patchGuildSetting(guild.id, path, ids[0], { actorId });
    };

    const dialARideRoles = template.dialARideRoles ?? {};
    for (const field of ['ridersList', 'pilotsList', 'driversList']) {
      mergeRoleList(`dialARide.${field}`, dialARideRoles[field]);
    }
    for (const [key, names] of Object.entries(template.featureRoles ?? {})) {
      mergeRoleList(`access.featureRoles.${key}`, names);
    }
    const teleportRoles = template.teleportRoles ?? {};
    for (const field of ['tpHomeRoleIds', 'teamTpRoleIds', 'teamSummonRoleIds']) {
      mergeRoleList(`teleports.${field}`, teleportRoles[field]);
    }

    const templateKits = template.kits ?? [];
    if (templateKits.length > 0) {
      const current = settings.misc?.kits ?? [];
      const existingKeys = new Set(current.map((kit) => keyOf(kit.name)));
      const merged = [...current];
      for (const kit of templateKits) {
        const label = String(kit.name ?? '').trim();
        const key = keyOf(label);
        if (!key || existingKeys.has(key)) continue;

        const roleId = kit.roleName ? roleMap.get(keyOf(kit.roleName)) : kit.roleId ?? null;
        merged.push({
          name: label,
          price: Math.max(0, Number(kit.price) || 0),
          rconCommand: String(kit.rconCommand ?? ''),
          ...(roleId ? { roleId } : {}),
        });
        existingKeys.add(key);
        kitsAdded += 1;
      }

      if (kitsAdded > 0) patchGuildSetting(guild.id, 'misc.kits', merged, { actorId });
    }
  } catch (error) {
    errors.push(`settings: ${error.message}`);
  }

  // Link the two killfeed boards by their internal role, not by channel name.
  const localKillfeedId = channelIds.get('killfeed');
  const globalKillfeedId = channelIds.get('global-killfeed');
  if (localKillfeedId || globalKillfeedId) {
    try {
      const current = getGuildSettings(guild.id) ?? {};
      if (localKillfeedId && current.channels?.killfeed !== localKillfeedId) {
        patchGuildSetting(guild.id, 'channels.killfeed', localKillfeedId, { actorId });
      }
      if (globalKillfeedId && current.channels?.globalKillfeed !== globalKillfeedId) {
        patchGuildSetting(guild.id, 'channels.globalKillfeed', globalKillfeedId, { actorId });
      }
    } catch (error) {
      errors.push(`killfeed channels: ${error.message}`);
    }
  }

  // Tickets live in the Support category, and the ticket panels live there too.
  const supportCategoryId = categoryMap.get(keyOf('Support')) ?? null;
  const playerSupportId = channelIds.get('player-support') ?? null;
  const botOwnerSupportId = channelIds.get('bot-owner-support') ?? null;
  if (supportCategoryId || playerSupportId || botOwnerSupportId) {
    try {
      const current = getGuildSettings(guild.id) ?? {};
      const tickets = current.tickets ?? {};
      const roleNameById = new Map(
        (template.roles ?? [])
          .map((entry) => [roleMap.get(keyOf(entry.name)), String(entry.name ?? '')])
          .filter(([id]) => id),
      );
      const templateStaffIds = [
        ...new Set((template.staffRoles ?? []).map((name) => roleMap.get(keyOf(name))).filter(Boolean)),
      ];
      const primaryStaffId =
        templateStaffIds.find((id) => /^(support team|staff)$/i.test(roleNameById.get(id) ?? '')) ??
        templateStaffIds.find((id) => /support|staff/i.test(roleNameById.get(id) ?? '')) ??
        templateStaffIds[0] ??
        null;
      const templateOwnerIds = (template.roles ?? [])
        .map((entry) => ({ name: String(entry.name ?? ''), id: roleMap.get(keyOf(entry.name)) }))
        .filter((entry) => entry.id);
      const templateBotOwnerId =
        templateOwnerIds.find((entry) => /^(astro(bot)? owner|bot owner)$/i.test(entry.name))?.id ??
        templateOwnerIds.find((entry) => /\bowner\b/i.test(entry.name))?.id ??
        null;
      const existingSupportIds = Array.isArray(tickets.supportRoleIds) ? tickets.supportRoleIds : [];
      const supportRoleIds = [...new Set([...existingSupportIds, ...templateStaffIds])];
      const nextTickets = {
        ...tickets,
        ...(supportCategoryId ? { supportCategoryId, openCategoryId: null, closedCategoryId: null } : {}),
        ...(playerSupportId ? { playerChannelId: playerSupportId } : {}),
        ...(botOwnerSupportId ? { botOwnerChannelId: botOwnerSupportId } : {}),
        ...(tickets.staffRoleId ? {} : primaryStaffId ? { staffRoleId: primaryStaffId } : {}),
        ...(tickets.botOwnerRoleId ? {} : templateBotOwnerId ? { botOwnerRoleId: templateBotOwnerId } : {}),
        ...(supportRoleIds.length ? { supportRoleIds } : {}),
      };
      if (JSON.stringify(nextTickets) !== JSON.stringify(tickets)) {
        patchGuildSetting(guild.id, 'tickets', nextTickets, { actorId });
      }
      if (playerSupportId && current.channels?.tickets !== playerSupportId) {
        patchGuildSetting(guild.id, 'channels.tickets', playerSupportId, { actorId });
      }
    } catch (error) {
      errors.push(`support settings: ${error.message}`);
    }
  }

  // Icons before panels: a newly applied template should show our SVG art on
  // its cards, not fall back to unicode emoji.
  await ensureGuildIcons(guild).catch((error) => errors.push(`icons: ${error.message}`));

  const panels = await deployTemplatePanels({ guild, template, channelIds, actorId });
  errors.push(...panels.errors);

  // A fresh layout gets one previews index card. Panel posts only appear when
  // staff upload them with /preview, so an install never adds six blank posts.
  if (officialGuild) {
    await ensurePreviewIndex(guild).catch((error) => errors.push(`previews: ${error.message}`));
    await ensureUpdateIntro(guild).catch((error) => errors.push(`updates: ${error.message}`));
  }

  return {
    wiped,
    rolesCreated,
    rolesUpdated,
    categoriesCreated,
    categoriesRenamed,
    channelsCreated,
    channelsRenamed,
    prunedChannels,
    prunedCategories,
    pruneKept,
    skipped,
    staffMerged,
    kitsAdded,
    roleBackup,
    roleRestore,
    rollback,
    panelsPosted: panels.posted,
    panels: panels.channels,
    errors,
  };
}

const log = createLogger('template-service');

/**
 * One answer for "what may this copy do now": `open`, `running`, `used`,
 * `expired` or `missing`. The panel, the buttons and the undo all read this,
 * so the rules cannot drift apart.
 */
export function undoState(record, now = Date.now()) {
  if (!record) return 'missing';
  if (record.used_at) return 'used';
  if (Number(record.expires_at) <= now) return 'expired';
  if (record.started_at && now - Number(record.started_at) < ROLLBACK_CLAIM_MS) return 'running';
  return 'open';
}

/** True only when the copy can start an undo right now. */
export function rollbackIsOpen(record, now = Date.now()) {
  return undoState(record, now) === 'open';
}

/**
 * Puts back the layout saved before a template apply.
 *
 * The undo is a normal apply of the saved copy, so it wipes and rebuilds in
 * the same way and writes its own result. It does not save another undo copy.
 */
export async function undoTemplateRollback(guild, rollbackId, { actorId = null, allowExpired = false } = {}) {
  if (!guild?.id) throw new ValidationError('This command must be used inside a server.');
  const record = getTemplateRollback(guild.id, rollbackId);
  if (!record || !record.payload) throw new ValidationError('That undo copy is gone.');
  const state = undoState(record);
  if (state === 'used') throw new ValidationError('This undo was already used.');
  // An expired copy is a restore point, not an undo. Only the explicit
  // restore command passes `allowExpired`.
  if (state === 'expired' && !allowExpired) throw new ValidationError('The 24-hour undo window has passed.');
  if (state === 'running') throw new ValidationError('An undo for this copy is already running. Wait a minute and try again.');

  // Claim the copy before the apply. The update is atomic, so a double click
  // cannot start a second rebuild of the same layout. The copy is only closed
  // when the rebuild succeeds, so a crash can never use it up.
  if (!claimTemplateRollback(guild.id, record.id)) {
    const current = getTemplateRollback(guild.id, record.id);
    if (!current || current.used_at) throw new ValidationError('This undo was already used.');
    throw new ValidationError('An undo for this copy is already running. Wait a minute and try again.');
  }

  try {
    const result = await applyGuildTemplate(guild, record.payload, {
      actorId,
      wipe: true,
      captureRollback: false,
    });
    const closed = markTemplateRollbackUsed(guild.id, record.id);
    if (!closed) {
      // The layout is back, but the copy stayed open. Never hide this: a later
      // click would wipe and rebuild the same layout again.
      log.warn(`Undo copy ${record.id} stayed open after a successful rebuild.`);
    }
    return { ...result, undoClosed: closed };
  } catch (error) {
    // Release the claim, so a failed undo can be tried again.
    clearTemplateRollbackStart(guild.id, record.id);
    throw error;
  }
}

/**
 * Checks the bot can act before an install starts.
 *
 * Fatal blockers stop the confirm button. Warnings list roles the bot cannot
 * edit because they sit at or above its highest role; the install keeps those
 * roles and reports them, so they must not block the whole layout.
 */
export function templatePreflight(guild, template) {
  const blockers = [];
  const warnings = [];
  const me = guild?.members?.me ?? null;

  if (!me) {
    blockers.push('The bot is not in this server.');
  } else {
    const permissions = me.permissions;
    const missing = [];
    if (!permissions?.has?.('ManageRoles')) missing.push('Manage Roles');
    if (!permissions?.has?.('ManageChannels')) missing.push('Manage Channels');
    if (missing.length) blockers.push(`The bot is missing: ${missing.join(', ')}.`);
  }

  const roleCount = guild?.roles?.cache?.size ?? 0;
  if (roleCount + (template.roles?.length ?? 0) > 250) {
    blockers.push(`The server would have more than 250 roles (${roleCount} now). Remove some roles first.`);
  }
  const channelCount = guild?.channels?.cache?.size ?? 0;
  if (channelCount + (template.channels?.length ?? 0) > 500) {
    blockers.push(`The server would have more than 500 channels (${channelCount} now). Remove some channels first.`);
  }

  if (me) {
    const highest = me.roles?.highest?.position ?? -1;
    const wanted = new Set((template.roles ?? []).map((entry) => keyOf(entry.name)));
    const blocked = [...(guild.roles?.cache?.values?.() ?? [])]
      .filter((role) => !role.managed && wanted.has(keyOf(role.name)) && role.position >= highest)
      .map((role) => role.name);
    if (blocked.length) {
      warnings.push(
        `The bot cannot edit ${blocked.length} role(s) above its own role: ${blocked.slice(0, 5).join(', ')}${blocked.length > 5 ? ` +${blocked.length - 5} more` : ''}. Move the bot role higher, or the install will keep these roles as they are.`,
      );
    }
  }

  return { blockers, warnings, ok: blockers.length === 0 };
}

/**
 * Non-destructive preview: what the template would add to this guild, and what
 * already exists by name/type/parent and will therefore be reused.
 */
function channelMatchesEntry(channel, entry) {
  const key = keyOf(entry?.name);
  if (!key || channel.type === ChannelType.GuildCategory) return false;
  const typeOk =
    channel.type === entry.type ||
    (entry.type === ChannelType.GuildAnnouncement && channel.type === ChannelType.GuildText);
  if (!typeOk) return false;
  return channelNameKey(channel) === key;
}

/** Channels a prune must never delete: system channels, settings and live bot channels. */
function protectedChannelIds(guild) {
  const ids = new Set(
    [
      guild?.systemChannelId,
      guild?.rulesChannelId,
      guild?.publicUpdatesChannelId,
      guild?.safetyAlertsChannelId,
      guild?.afkChannelId,
      guild?.widgetChannelId,
    ]
      .filter(Boolean)
      .map(String),
  );
  const channels = [...(guild?.channels?.cache?.values?.() ?? [])];
  for (const channel of channels) {
    // The previews board is official and managed by /preview; never prune it.
    if (/bot.?previews/i.test(normalizeStructureName(channel.name))) ids.add(String(channel.id));
  }
  try {
    const channelIds = new Set(channels.map((channel) => String(channel.id)));
    const scan = (value, depth = 0) => {
      if (depth > 8) return;
      if (typeof value === 'string') {
        if (channelIds.has(value)) ids.add(value);
      } else if (Array.isArray(value)) {
        for (const entry of value) scan(entry, depth + 1);
      } else if (value && typeof value === 'object') {
        for (const entry of Object.values(value)) scan(entry, depth + 1);
      }
    };
    scan(getGuildSettings(guild?.id));
  } catch {
    // Without readable settings, only system channels are protected.
  }
  try {
    // Read-only queue boards are owned by the stats loop and must keep their ids.
    for (const row of listStatsChannelNames(guild?.id)) ids.add(String(row.channel_id));
  } catch {
    // Pre-migration databases have no saved stats channels.
  }
  try {
    // An open support ticket must not disappear when a template is applied.
    for (const ticket of listTickets(guild?.id, { status: 'open', limit: 1000 })) {
      if (ticket?.channel_id) ids.add(String(ticket.channel_id));
    }
  } catch {
    // Tickets are optional; layout apply still works without the table.
  }
  return ids;
}

/** Extra channels and categories a prune would remove, with the kept labels. */
function collectTemplatePrune(guild, template) {
  const payload = template?.payload ?? template ?? {};
  const channels = [...(guild?.channels?.cache?.values?.() ?? [])];
  const desiredCategoryKeys = new Set((payload.categories ?? []).map((entry) => keyOf(entry.name)).filter(Boolean));
  const channelEntries = (payload.channels ?? []).filter((entry) => keyOf(entry.name));
  const protectedIds = protectedChannelIds(guild);
  const kept = [];
  const keptIds = new Set();
  const extraChannels = [];
  let pruneSettings = {};
  try {
    pruneSettings = getGuildSettings(guild?.id) ?? {};
  } catch {
    pruneSettings = {};
  }
  // Each template entry can keep one channel. Extra duplicates are pruned.
  const matchedIds = new Set();
  for (const entry of channelEntries) {
    const preferredId = settingChannelId(entry, pruneSettings);
    const found =
      (preferredId &&
        channels.find(
          (channel) =>
            String(channel.id) === String(preferredId) &&
            !matchedIds.has(channel.id) &&
            channelMatchesEntry(channel, entry),
        )) ||
      channels.find((channel) => !matchedIds.has(channel.id) && channelMatchesEntry(channel, entry));
    if (found) matchedIds.add(found.id);
  }
  for (const channel of channels) {
    if (channel.type === ChannelType.GuildCategory) continue;
    if (protectedIds.has(String(channel.id)) || !CLONED_CHANNEL_TYPES.has(channel.type)) {
      kept.push(channel.name);
      keptIds.add(channel.id);
      continue;
    }
    if (matchedIds.has(channel.id)) {
      keptIds.add(channel.id);
      continue;
    }
    extraChannels.push(channel);
  }

  const extraCategories = [];
  for (const category of channels.filter((channel) => channel.type === ChannelType.GuildCategory)) {
    if (desiredCategoryKeys.has(keyOf(category.name)) || protectedIds.has(String(category.id))) continue;
    const stays = channels.some(
      (channel) =>
        channel.type !== ChannelType.GuildCategory &&
        channel.parentId === category.id &&
        keptIds.has(channel.id) &&
        !matchedIds.has(channel.id),
    );
    if (!stays) extraCategories.push(category);
  }

  return { channels: extraChannels, categories: extraCategories, kept };
}

/** Non-destructive preview of the extra channels and categories prune mode removes. */
export function planTemplatePrune(guild, template) {
  const plan = collectTemplatePrune(guild, template);
  return {
    channels: plan.channels.map((channel) => channel.name),
    categories: plan.categories.map((category) => category.name),
    kept: plan.kept,
  };
}

export function planGuildTemplate(guild, template) {
  const channels = [...(guild?.channels?.cache?.values?.() ?? [])];
  const roles = [...(guild?.roles?.cache?.values?.() ?? [])];

  const roleNames = new Set(roles.map((role) => keyOf(role.name)));
  const officialGuild = Boolean(env.discord.officialGuildId) && guild?.id === env.discord.officialGuildId;
  const officialOnlyKeys = new Set(OFFICIAL_STAFF_ROLES.map(keyOf));
  const categories = new Map(
    channels.filter((channel) => channel.type === ChannelType.GuildCategory).map((channel) => [keyOf(channel.name), channel]),
  );

  // Existing roles that the apply would edit. Shown before the confirm button
  // so an admin knows colours and permissions will change.
  const roleUpdates = [];
  for (const entry of template.roles ?? []) {
    const existing = roles.find((role) => !role.managed && keyOf(role.name) === keyOf(entry.name));
    if (existing && roleDiff(existing, entry)) roleUpdates.push(entry.name);
  }

  const seenRoles = new Set();
  let restrictedRoles = 0;
  const rolePlan = (template.roles ?? []).filter((entry) => {
    const key = keyOf(entry.name);
    if (!key || key === keyOf('@everyone') || roleNames.has(key) || seenRoles.has(key)) return false;
    seenRoles.add(key);
    if (!officialGuild && officialOnlyKeys.has(key)) {
      restrictedRoles += 1;
      return false;
    }
    return true;
  });

  const seenCategories = new Set();
  const categoryPlan = (template.categories ?? []).filter((entry) => {
    const key = keyOf(entry.name);
    if (!key || categories.has(key) || seenCategories.has(key)) return false;
    seenCategories.add(key);
    return true;
  });

  const seenChannels = new Set();
  const matchedPlanned = new Set();
  const channelPlan = (template.channels ?? []).filter((entry) => {
    const key = templateChannelKey(entry);
    if (!key || !keyOf(entry.name)) return false;
    const structuralKey = `${entry.type}:${key}`;
    if (seenChannels.has(structuralKey)) return false;
    seenChannels.add(structuralKey);
    const existing = channels.find(
      (channel) => !matchedPlanned.has(channel.id) && channelMatchesEntry(channel, entry),
    );
    if (existing) {
      matchedPlanned.add(existing.id);
      return false;
    }
    return true;
  });

  return {
    roles: rolePlan,
    roleUpdates,
    categories: categoryPlan,
    channels: channelPlan,
    existing: {
      roles: (template.roles ?? []).length - rolePlan.length - restrictedRoles,
      categories: (template.categories ?? []).length - categoryPlan.length,
      channels: (template.channels ?? []).length - channelPlan.length,
    },
    restrictedRoles,
    panels: planTemplatePanels(template),
  };
}

function serializeOverwrites(channel, roleById, guildId) {
  const bits = (value) => String(value?.bitfield ?? value ?? 0);
  return [...channel.permissionOverwrites.cache.values()]
    .map((overwrite) => {
      const allow = bits(overwrite.allow);
      const deny = bits(overwrite.deny);
      if (overwrite.type === OverwriteType.Member) {
        // A member has no stable name, so the user id is the only key. The
        // display name is kept only for a readable warning later.
        return {
          type: 'member',
          userId: String(overwrite.id),
          // Cached only. A member list fetch for every overwrite would slow a
          // large apply; the saved name is just a readable warning.
          memberName: channel.guild?.members?.cache?.get?.(overwrite.id)?.displayName ?? null,
          allow,
          deny,
        };
      }
      const role = roleById.get(overwrite.id);
      const name = overwrite.id === guildId ? '@everyone' : role?.name;
      return name ? { type: 'role', name, allow, deny } : null;
    })
    .filter(Boolean);
}

function resolveOverwrites(entries, roleMap, guildId) {
  const result = [];
  for (const entry of entries ?? []) {
    if (entry?.type === 'member') {
      if (!/^\d{17,20}$/.test(String(entry.userId ?? ''))) continue;
      try {
        result.push({
          id: String(entry.userId),
          type: OverwriteType.Member,
          memberName: entry.memberName ?? null,
          allow: BigInt(entry.allow ?? 0),
          deny: BigInt(entry.deny ?? 0),
        });
      } catch {
        // Ignore malformed permission data rather than aborting the whole apply.
      }
      continue;
    }
    if (entry?.type !== 'role' || !entry.name) continue;
    const key = keyOf(entry.name);
    const id = key === keyOf('@everyone') ? guildId : roleMap.get(key);
    if (!id) continue;
    try {
      result.push({
        id,
        type: OverwriteType.Role,
        allow: BigInt(entry.allow ?? 0),
        deny: BigInt(entry.deny ?? 0),
      });
    } catch {
      // Ignore malformed permission data rather than aborting the whole apply.
    }
  }
  return result;
}

/** Discord's "Unknown Member" code: the user is no longer in the server. */
const UNKNOWN_MEMBER = 10007;

/**
 * Writes member overwrites after the channel exists. A member who left the
 * server must never stop the channel from being created.
 *
 * The edit is the check. A failed edit for a left member says so with the saved
 * name, so the apply never fetches the member list first.
 */
async function applyMemberOverwrites(channel, resolved, { reason, label, errors }) {
  for (const overwrite of resolved.filter((entry) => entry.type === OverwriteType.Member)) {
    try {
      await channel.permissionOverwrites.edit(
        overwrite.id,
        {
          ...(overwrite.allow ? { allow: overwrite.allow } : {}),
          ...(overwrite.deny ? { deny: overwrite.deny } : {}),
        },
        { reason },
      );
    } catch (error) {
      const left = Number(error?.code) === UNKNOWN_MEMBER || /unknown member/i.test(String(error?.message ?? ''));
      const reasonText = left
        ? `${overwrite.memberName ?? 'a former member'} is no longer in the server`
        : error.message;
      errors.push(`member permissions ${label}: ${reasonText}`);
    }
  }
}
