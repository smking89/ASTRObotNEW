import { ValidationError } from '../core/errors.js';

function memberHasRole(member, roleId) {
  if (!member || !roleId) return false;
  const cache = member.roles?.cache;
  if (cache?.has) return cache.has(String(roleId));
  return Array.isArray(member.roles) && member.roles.includes(String(roleId));
}

/**
 * Base home slots plus every matching role bonus. Each role counts once, and
 * the total is capped at 20 slots.
 */
export function homeSlotLimit(settings, member = null) {
  const cfg = settings?.teleports ?? {};
  const base = Math.max(1, Math.trunc(Number(cfg.maxHomeSlots) || 1));
  const entries = Array.isArray(cfg.homeSlotsByRole) ? cfg.homeSlotsByRole : [];
  const seen = new Set();
  let extra = 0;
  for (const entry of entries) {
    const roleId = String(entry?.roleId ?? entry?.role ?? '').trim();
    const slots = Math.max(0, Math.trunc(Number(entry?.slots ?? entry?.extraSlots) || 0));
    if (!roleId || slots <= 0 || seen.has(roleId)) continue;
    seen.add(roleId);
    if (memberHasRole(member, roleId)) extra += slots;
  }
  return Math.min(20, base + extra);
}

export function assertHomeSlotAllowed(settings, member, slot) {
  const limit = homeSlotLimit(settings, member);
  const slotNumber = Math.max(1, Math.trunc(Number(slot) || 1));
  if (slotNumber > limit) {
    throw new ValidationError(`Your role allows ${limit} home slot${limit === 1 ? '' : 's'}. Pick a slot up to ${limit}.`);
  }
  return slotNumber;
}
