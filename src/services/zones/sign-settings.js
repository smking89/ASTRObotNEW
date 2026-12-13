import { getGuildSettings, patchGuildSetting } from '../../db/repositories/guilds.js';

/**
 * Player sign settings and ownership checks.
 *
 * Settings live in guild settings (SQLite), which is this bot's config store;
 * active signs and their expiry live in data/signs.json.
 */

export const SIGN_DEFAULTS = Object.freeze({
  enabled: true,
  allowPlayerSigns: false,
  requiredRoleId: null,
  cooldownSeconds: 3600,
  maxSignsPerPlayer: 1,
  maxCharacters: 10,
  playerSignDurationSeconds: 86400,
  adminSignsExpire: false,
  notifyChannelId: null,
});

/** Coalesces a stored settings object into the sign defaults. */
export function signSettings(settings) {
  const stored = settings?.signs ?? {};
  return {
    ...SIGN_DEFAULTS,
    ...Object.fromEntries(Object.entries(stored).filter(([, value]) => value !== undefined)),
  };
}

export function saveSignSettings(guildId, patch, actorId = null) {
  patchGuildSetting(guildId, 'signs', { ...signSettings(getGuildSettings(guildId)), ...patch }, { actorId });
  return signSettings(getGuildSettings(guildId));
}

export function isPlayerSignAllowed({ member, config }) {
  if (config.allowPlayerSigns) {
    if (config.requiredRoleId) {
      const roles = member?.roles?.cache;
      if (!roles?.has?.(config.requiredRoleId)) return { allowed: false, reason: `You need the <@&${config.requiredRoleId}> role to make a sign.` };
    }
    return { allowed: true };
  }
  return { allowed: false, reason: 'Player signs are off. Ask staff to make a sign, or ask them to turn player signs on.' };
}


