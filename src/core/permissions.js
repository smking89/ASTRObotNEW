import { PermissionFlagsBits } from 'discord.js';
import { env } from '../config/env.js';
import { PermissionError } from './errors.js';

/**
 * Access tiers are an ordered ladder. A member's granted set is computed once per
 * interaction and re-computed for every message component, so a panel button can
 * never be used to exceed the permissions of its originating command.
 */

export const ACCESS = Object.freeze({
  PLAYER: 'player',
  TEAM: 'team',
  STAFF: 'staff',
  ADMIN: 'admin',
  RESTRICTED: 'restricted',
  DEVELOPER: 'developer',
  OFFICIAL: 'official',
});

const LADDER = ['player', 'team', 'staff', 'admin', 'restricted', 'developer'];

export const ACCESS_LABELS = Object.freeze({
  player: 'Player',
  team: 'Team',
  staff: 'Staff',
  admin: 'Admin',
  restricted: 'Restricted',
  developer: 'Developer',
  official: 'Official Guild',
});

/** Discord permission bits implied by each tier, checked at the router layer. */
export const TIER_PERMISSION_BITS = Object.freeze({
  staff: [PermissionFlagsBits.ModerateMembers],
  admin: [PermissionFlagsBits.ManageGuild],
});

export function isValidAccess(tier) {
  return Object.values(ACCESS).includes(tier);
}

/**
 * Builds the set of tiers a member holds.
 * @param {object} params
 * @param {import('discord.js').GuildMember|null} params.member
 * @param {object} params.guildConfig merged guild settings
 * @param {boolean} params.inTeam whether the member belongs to any registered team
 */
function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return new Set();
  if (typeof roles.cache?.keys === 'function') return new Set(roles.cache.keys());
  if (Array.isArray(roles)) return new Set(roles);
  return new Set();
}

/** Handles both a cached GuildMember and a raw interaction member (string bits). */
function memberHasPermission(member, bit) {
  const permissions = member?.permissions;
  if (!permissions) return false;
  if (typeof permissions.has === 'function') return permissions.has(bit);
  if (typeof permissions === 'string') {
    try {
      return (BigInt(permissions) & BigInt(bit)) === BigInt(bit);
    } catch {
      return false;
    }
  }
  return false;
}

export function resolveGrants({ member, guild = null, guildConfig, inTeam = false }) {
  const grants = new Set([ACCESS.PLAYER]);
  if (!member) return grants;

  const access = guildConfig?.access ?? {};
  const roleIds = memberRoleIds(member);
  const intersects = (configured = []) => configured.some((roleId) => roleIds.has(roleId));
  const guildId = guild?.id ?? member.guild?.id ?? null;
  const ownerId = guild?.ownerId ?? member.guild?.ownerId ?? null;

  const isDeveloper = env.discord.developerIds.includes(member.id);
  const isOwner = Boolean(ownerId && member.id === ownerId);
  const inOfficialGuild = Boolean(env.discord.officialGuildId && guildId === env.discord.officialGuildId);
  // The owner of OFFICIAL_GUILD_ID is the operator, so they keep developer access
  // as a fallback: an empty DEVELOPER_IDS must not lock the bot out of /dev.
  const holdsDeveloper = isDeveloper || (isOwner && inOfficialGuild);

  if (isOwner || holdsDeveloper) {
    // A guild owner holds every tier inside their own guild, but the developer
    // tier stays on the DEVELOPER_IDS allowlist: /dev subcommands change other
    // guilds' plans, licenses and approvals.
    for (const tier of LADDER) {
      if (tier === ACCESS.DEVELOPER && !holdsDeveloper) continue;
      grants.add(tier);
    }
    if (inOfficialGuild) grants.add(ACCESS.OFFICIAL);
    return grants;
  }

  if (inTeam) grants.add(ACCESS.TEAM);

  const staffBit = memberHasPermission(member, PermissionFlagsBits.ModerateMembers);
  const adminBit = memberHasPermission(member, PermissionFlagsBits.Administrator);

  // The staff ladder: co-owner and head admin sit above admin, mod and
  // support sit at the staff tier.
  const coOwnerRoles = guildConfig?.staff?.coOwnerRoleIds ?? [];
  const headAdminRoles = access.headAdminRoleIds ?? [];
  const modRoles = access.modRoleIds ?? [];
  const supportRoles = access.supportRoleIds ?? [];
  const isCoOwner = intersects(coOwnerRoles);
  const isHeadAdmin = intersects(headAdminRoles);

  if (staffBit || isCoOwner || intersects(access.staffRoleIds) || intersects(modRoles) || intersects(supportRoles)) {
    grants.add(ACCESS.TEAM);
    grants.add(ACCESS.STAFF);
  }

  if (adminBit || isCoOwner || intersects(access.adminRoleIds) || intersects(headAdminRoles)) {
    grants.add(ACCESS.TEAM);
    grants.add(ACCESS.STAFF);
    grants.add(ACCESS.ADMIN);
  }

  // "Restricted" is for specifically authorized roles. Administrators pass by
  // default because Administrator is Discord's absolute guild permission; a guild
  // can demand an explicit restricted role with access.strictRestricted = true.
  // Head admin keeps the restricted tier even when a guild asks for an
  // explicit restricted role: that is the one power it has over Admin.
  const restrictedByRole = intersects(access.restrictedRoleIds);
  if (restrictedByRole || isHeadAdmin || (grants.has(ACCESS.ADMIN) && !access.strictRestricted)) {
    grants.add(ACCESS.RESTRICTED);
  }

  if (env.discord.officialGuildId && guildId === env.discord.officialGuildId) {
    grants.add(ACCESS.OFFICIAL);
  }

  return grants;
}

/** True only for the guild owner or a member with the admin grant itself. */
export function hasOwnerAdminAccess({ grants = null, guild = null, member = null, userId = null } = {}) {
  const ownerId = guild?.ownerId ?? member?.guild?.ownerId ?? null;
  const actorId = userId ?? member?.id ?? null;
  if (ownerId && actorId && String(ownerId) === String(actorId)) return true;
  return Boolean(grants?.has?.(ACCESS.ADMIN));
}

/** Throws unless the member is the guild owner or an admin. */
export function assertOwnerAdmin(ctx, message = 'Only the server owner and admins can use this.') {
  if (hasOwnerAdminAccess(ctx)) return;
  throw new PermissionError('Admin', { userMessage: message });
}

/** True when the member's set satisfies the required tier. */
export function hasAccess(grants, required = ACCESS.PLAYER) {
  if (!required) return true;

  if (required === ACCESS.OFFICIAL) return grants.has(ACCESS.OFFICIAL);

  const requiredRank = LADDER.indexOf(required);
  if (requiredRank === -1) return false;

  // Any grant at or above the required rank satisfies it. Official is not part of
  // the ladder, so it is handled above.
  return LADDER.some((tier) => grants.has(tier) && LADDER.indexOf(tier) >= requiredRank);
}

/** Bitfield check used for both command modules and component handlers. */
export function hasPermissionBits(member, bits) {
  const requirements = normalizeBits(bits);
  if (requirements.length === 0) return true;
  if (!member) return false;
  return requirements.every((bit) => memberHasPermission(member, bit));
}

export function normalizeBits(bits) {
  if (!bits) return [];
  const list = Array.isArray(bits) ? bits : [bits];
  return list.filter((bit) => typeof bit === 'bigint' || typeof bit === 'number');
}

export function describeAccess(required) {
  return ACCESS_LABELS[required] ?? required;
}
