import { ValidationError, PermissionError } from '../core/errors.js';
import { featureRoleKeyForPath, featureForCommand, featureForPanel } from './feature-service.js';

/**
 * Feature role gates and other role helpers shared by Discord, panels and the
 * in-game action engine.
 *
 * An empty role list means the feature is open to everyone. Staff and admins
 * always pass so they can still configure and test their server.
 */

export const FEATURE_ROLE_LABELS = Object.freeze({
  shop: 'Shop',
  market: 'Player marketplace',
  play: 'Casino games',
  lfg: 'Looking for Group',
  claim: 'Daily rewards and claims',
  battlePass: 'Battle pass',
  team: 'Teams and clans',
  bounty: 'Bounties',
  challenges: 'Challenges and progression',
  referrals: 'Referrals',
  leaderboards: 'Leaderboards',
  events: 'Server events',
  support: 'Support tickets',
  moderation: 'Moderation commands',
  freeroles: 'Free roles',
  dialARide: 'Dial-A-Ride',
});

export const TELEPORT_ROLE_KEYS = Object.freeze({
  home: 'tpHomeRoleIds',
  'team-tp': 'teamTpRoleIds',
  'team-summon': 'teamSummonRoleIds',
});

/** Player-facing component handlers mapped to their feature role key. */
const COMPONENT_ROLE_KEYS = Object.freeze({
  shop: 'shop',
  market: 'market',
  play: 'play',
  lfg: 'lfg',
  claim: 'claim',
  bp: 'battlePass',
  team: 'team',
  bounty: 'bounty',
  prog: 'challenges',
  ref: 'referrals',
  lb: 'leaderboards',
  events: 'events',
  cvote: 'events',
  ticket: 'support',
  freeroles: 'freeroles',
});

export function normalizeRoleIds(value) {
  const raw = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(raw.map((id) => String(id ?? '').trim()).filter((id) => /^\d{17,20}$/.test(id)))];
}

export function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return new Set();
  if (typeof roles.cache?.keys === 'function') return new Set([...roles.cache.keys()].map(String));
  if (Array.isArray(roles)) return new Set(roles.map(String));
  return new Set();
}

export function memberHasAnyRole(member, roleIds) {
  const ids = normalizeRoleIds(roleIds);
  if (ids.length === 0) return true;
  if (!member) return false;
  const have = memberRoleIds(member);
  return ids.some((id) => have.has(id));
}

/** True when a member holds the staff or admin tier and may bypass player gates. */
export function isGateBypass(grants) {
  if (!grants) return false;
  return grants.has?.('admin') || grants.has?.('staff') || grants.has?.('restricted');
}

/** Discord permission fallback for in-game actions outside a router context. */
export function memberCanBypassGates(member) {
  return Boolean(member?.permissions?.has?.('ManageGuild') || member?.permissions?.has?.('Administrator'));
}

export function featureRoleIds(settings, key) {
  if (!key) return [];
  const configured = settings?.access?.featureRoles ?? {};
  return normalizeRoleIds(configured[key]);
}

export function featureRoleGate(settings, key, member, { bypass = false } = {}) {
  const roleIds = featureRoleIds(settings, key);
  if (roleIds.length === 0 || bypass) return { roleIds, restricted: roleIds.length > 0, allowed: true };
  return { roleIds, restricted: true, allowed: memberHasAnyRole(member, roleIds) };
}

export function roleGateError(key, roleIds) {
  const label = FEATURE_ROLE_LABELS[key] ?? 'This feature';
  const list = normalizeRoleIds(roleIds)
    .map((id) => `<@&${id}>`)
    .join(', ');
  return new ValidationError(
    `${label} needs one of these roles: ${list}. Ask an admin to give you one of these roles, or update Feature roles in /config.`,
  );
}

/** Throws when the member lacks a configured feature role. Staff bypass. */
export function assertFeatureRole({ settings, key, member, grants = null }) {
  if (!key) return;
  const gate = featureRoleGate(settings, key, member, { bypass: isGateBypass(grants) });
  if (gate.allowed) return;
  const denied = roleGateError(key, gate.roleIds);
  throw new PermissionError('role gate', {
    message: denied.message,
    userMessage: denied.message,
    meta: { roleGate: key, roleIds: gate.roleIds },
  });
}

export function assertCommandRole({ settings, commandName, member, grants }) {
  const path = featureForCommand(commandName);
  const key = featureRoleKeyForPath(path);
  assertFeatureRole({ settings, key, member, grants });
}

export function assertPanelRole({ settings, panelId, member, grants }) {
  const path = featureForPanel(panelId);
  const key = featureRoleKeyForPath(path);
  assertFeatureRole({ settings, key, member, grants });
}

export function componentRoleKey(handlerId, args = []) {
  if (handlerId === 'openpanel') {
    const target = String(args?.[0] ?? '');
    return featureRoleKeyForPath(featureForPanel(target));
  }
  return COMPONENT_ROLE_KEYS[String(handlerId ?? '')] ?? null;
}

export function teleportRoleIds(settings, action) {
  const key = TELEPORT_ROLE_KEYS[String(action ?? '')] ?? null;
  if (!key) return [];
  return normalizeRoleIds(settings?.teleports?.[key]);
}

/** Optional extra role gate for teleport actions, checked after the switch/VIP gate. */
export function teleportRoleGate(settings, action, member) {
  const roleIds = teleportRoleIds(settings, action);
  if (roleIds.length === 0) return { roleIds, allowed: true };
  return { roleIds, allowed: memberHasAnyRole(member, roleIds) };
}
