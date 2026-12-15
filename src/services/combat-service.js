import { getLinkByGamertag } from '../db/repositories/links.js';
import { combatRemaining, getCombatState, setCombatLock } from '../db/repositories/unified-actions.js';

/**
 * Combat Lock: PvP damage or a PvP kill locks both players for a configurable
 * time. Every action layer reads the same `combat_state` row, so a fight in
 * game blocks kits, teleports and vehicles in Discord as well.
 */

export const DEFAULT_COMBAT_SETTINGS = Object.freeze({
  enabled: true,
  durationSeconds: 45,
  triggerPvpDamage: true,
  triggerPvpKill: true,
  raidBlock: false,
  blockTeleports: true,
  blockDialARide: true,
  blockKits: true,
});

export const COMBAT_FEATURE_INFO = Object.freeze({
  teleports: { toggle: 'blockTeleports', label: 'teleporting' },
  dar: { toggle: 'blockDialARide', label: 'summoning vehicles' },
  kits: { toggle: 'blockKits', label: 'claiming kits or shop deliveries' },
});

export function combatSettings(settings) {
  const raw = settings?.combat ?? {};
  return {
    ...DEFAULT_COMBAT_SETTINGS,
    ...raw,
    durationSeconds: Math.max(1, Number(raw.durationSeconds) || DEFAULT_COMBAT_SETTINGS.durationSeconds),
  };
}

export function combatLockMessage(seconds, feature = 'actions') {
  const info = COMBAT_FEATURE_INFO[feature] ?? { label: feature };
  const wait = Math.max(1, Math.ceil(Number(seconds) || 0));
  return `⚔️ Combat Locked for ${wait}s! Wait ${wait}s before ${info.label}.`;
}

/** Active lock for a feature, or null when the master or feature toggle is off. */
export function combatLockFor({ guildId, userId, feature = 'actions', settings, now = Date.now() }) {
  if (!guildId || !userId) return null;
  const config = combatSettings(settings);
  if (!config.enabled) return null;
  const info = COMBAT_FEATURE_INFO[feature];
  if (info && config[info.toggle] === false) return null;

  const left = combatRemaining(guildId, userId, now);
  if (left <= 0) return null;
  const seconds = Math.max(1, Math.ceil(left / 1000));
  return {
    locked: true,
    seconds,
    left,
    reason: getCombatState(guildId, userId, now)?.reason ?? 'pvp',
    message: combatLockMessage(seconds, feature),
  };
}

/** Flags one or more Discord user ids; longer existing locks are preserved. */
export function flagCombatUsers({ guildId, userIds = [], reason = 'pvp', settings, now = Date.now() }) {
  if (!guildId) return null;
  const config = combatSettings(settings);
  if (!config.enabled) return null;
  const unique = [...new Set(userIds.map((id) => (id == null ? '' : String(id))).filter((id) => /^\d{17,20}$/.test(id)))];
  if (unique.length === 0) return null;
  const lockedUntil = Number(now) + config.durationSeconds * 1000;
  for (const userId of unique) {
    setCombatLock({ guildId, userId, lockedUntil, reason, now });
  }
  return { lockedUntil, durationSeconds: config.durationSeconds, userIds: unique, reason };
}

export function flagCombatByGamertags({ guildId, gamertags = [], reason = 'pvp', settings, now = Date.now() }) {
  const userIds = [];
  for (const gamertag of gamertags) {
    if (!gamertag) continue;
    const link = getLinkByGamertag(guildId, gamertag);
    if (link?.user_id) userIds.push(String(link.user_id));
  }
  return flagCombatUsers({ guildId, userIds, reason, settings, now });
}

/** PvP kill from the RCON stream: both killer and victim are flagged. */
export function flagCombatFromKill({
  guildId,
  killerUserId = null,
  victimUserId = null,
  killerGamertag = null,
  victimGamertag = null,
  settings,
  now = Date.now(),
}) {
  const config = combatSettings(settings);
  if (!config.enabled || config.triggerPvpKill === false) return null;
  const ids = [killerUserId, victimUserId].filter(Boolean).map(String);
  if (ids.length === 0) {
    return flagCombatByGamertags({
      guildId,
      gamertags: [killerGamertag, victimGamertag],
      reason: 'pvp-kill',
      settings,
      now,
    });
  }
  return flagCombatUsers({ guildId, userIds: ids, reason: 'pvp-kill', settings, now });
}

/**
 * RCON damage line:
 *  - direct player damage (`victim` parsed from a non-structure target) locks
 *    both attacker and victim.
 *  - structure damage with an owner locks attacker and owner only when Raid
 *    Block is enabled.
 */
export function flagCombatFromDamage({ guildId, event, settings, now = Date.now() }) {
  const config = combatSettings(settings);
  if (!config.enabled || !event) return null;
  const attacker = event.attacker?.name ?? null;
  if (!attacker) return null;

  let changed = [];
  if (event.victim?.name && config.triggerPvpDamage !== false) {
    if (String(event.victim.name).toLowerCase() !== String(attacker).toLowerCase()) {
      const result = flagCombatByGamertags({
        guildId,
        gamertags: [attacker, event.victim.name],
        reason: 'pvp-damage',
        settings,
        now,
      });
      if (result) changed = [...changed, ...result.userIds];
    }
  }

  if (config.raidBlock && event.owner?.name) {
    if (String(event.owner.name).toLowerCase() !== String(attacker).toLowerCase()) {
      const result = flagCombatByGamertags({
        guildId,
        gamertags: [attacker, event.owner.name],
        reason: 'raid-block',
        settings,
        now,
      });
      if (result) changed = [...changed, ...result.userIds];
    }
  }

  return changed.length > 0 ? { userIds: [...new Set(changed)] } : null;
}
