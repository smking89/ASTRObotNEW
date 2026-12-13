import { getGuildSettings } from '../db/repositories/guilds.js';

/**
 * One access rule for server analytics: guild owner, Administrator, or a role
 * listed as a Co-Owner. The panel, the command and the staff-hub button all
 * call this, so a co-owner can never pass one gate and fail the next.
 */
export function canViewAnalytics(ctx) {
  if (ctx.guild?.ownerId && String(ctx.guild.ownerId) === String(ctx.userId)) return true;
  if (ctx.grants?.has?.('admin')) return true;

  const staff = getGuildSettings(ctx.guildId)?.staff ?? {};
  const roles = staff.coOwnerRoleIds ?? staff.coOwnerRoleId ?? [];
  const list = Array.isArray(roles) ? roles : [roles];
  if (list.length === 0) return false;

  const member = ctx.member ?? ctx.interaction?.member ?? null;
  return list.some((roleId) => Boolean(roleId) && Boolean(member?.roles?.cache?.has?.(String(roleId))));
}
