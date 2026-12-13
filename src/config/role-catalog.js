import { PermissionFlagsBits } from 'discord.js';

/**
 * The core roles every AstroBot layout ships with. Both template families
 * build their role lists through `withCoreRoles`, so a role exists with the
 * same name, colour and permissions in every template.
 */

const bits = (...names) => names.reduce((acc, name) => acc | PermissionFlagsBits[name], 0n).toString();

const OWNER = bits(
  'ManageGuild',
  'ManageRoles',
  'ManageChannels',
  'ManageMessages',
  'KickMembers',
  'BanMembers',
  'ModerateMembers',
  'ViewAuditLog',
  'ManageWebhooks',
  'MentionEveryone',
);
const ADMIN = bits(
  'ManageRoles',
  'ManageChannels',
  'ManageMessages',
  'KickMembers',
  'BanMembers',
  'ModerateMembers',
  'ViewAuditLog',
  'ManageWebhooks',
);
const MOD = bits('ManageMessages', 'KickMembers', 'ModerateMembers', 'ViewAuditLog');

/** One shared definition of the staff permission tiers. */
export const STAFF_PERMISSIONS = Object.freeze({ owner: OWNER, admin: ADMIN, moderator: MOD });

export const CORE_ROLES = Object.freeze([
  Object.freeze({ name: 'Server Owner', color: 0xc27c0e, permissions: OWNER, hoist: true, mentionable: true }),
  Object.freeze({ name: 'Server Admin', color: 0x992d22, permissions: ADMIN, hoist: true }),
  Object.freeze({ name: 'Server Moderator', color: 0xa84300, permissions: MOD, hoist: true }),
  Object.freeze({ name: 'VIP', color: 0x00ffff, permissions: '0' }),
  Object.freeze({ name: 'Donator', color: 0x00ff7f, permissions: '0' }),
  Object.freeze({ name: 'Verified Player', color: 0x3ba55c, permissions: '0' }),
  Object.freeze({ name: 'AstroBot', color: 0x4682b4, permissions: '0' }),
]);

/** Adds a missing core role, or makes the existing one match the catalog. */
export function withCoreRoles(roles = []) {
  const key = (name) => String(name ?? '').trim().toLowerCase();
  const out = [...roles];
  for (const role of CORE_ROLES) {
    const index = out.findIndex((entry) => key(entry?.name) === key(role.name));
    if (index < 0) {
      out.push({ ...role });
      continue;
    }
    const existing = out[index];
    out[index] = {
      ...existing,
      color: role.color,
      permissions: role.permissions,
      hoist: role.hoist ?? existing.hoist,
      mentionable: role.mentionable ?? existing.mentionable,
    };
  }
  return out;
}
