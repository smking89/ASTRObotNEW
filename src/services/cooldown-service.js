import { getDb } from '../db/index.js';
import { getGuildSettings } from '../db/repositories/guilds.js';
import { economyScopeKey } from './economy-service.js';
import { clearServerClaims } from './kit-service.js';

/** Admin/owner tools to wipe cooldown timers for one player or the whole server. */

const changes = (result) => Number(result?.changes ?? 0);

function resetDaily(guildId, userId = null) {
  const settings = getGuildSettings(guildId);
  const scopes = [...new Set([String(guildId), economyScopeKey(guildId, settings)])];
  const placeholders = scopes.map(() => '?').join(', ');
  if (userId) {
    return changes(
      getDb()
        .prepare(`UPDATE players SET last_daily = NULL WHERE guild_id IN (${placeholders}) AND user_id = ?`)
        .run(...scopes, String(userId)),
    );
  }
  return changes(
    getDb()
      .prepare(`UPDATE players SET last_daily = NULL WHERE guild_id IN (${placeholders})`)
      .run(...scopes),
  );
}

export function clearPlayerCooldowns({ guildId, userId }) {
  const db = getDb();
  const cooldowns = changes(
    db.prepare('DELETE FROM player_cooldowns WHERE guild_id = ? AND user_id = ?').run(String(guildId), String(userId)),
  );
  const kitClaims = changes(
    db.prepare('DELETE FROM kit_claims WHERE guild_id = ? AND user_id = ?').run(String(guildId), String(userId)),
  );
  const daily = resetDaily(guildId, userId);
  const combatLocks = changes(
    db.prepare('DELETE FROM combat_state WHERE guild_id = ? AND user_id = ?').run(String(guildId), String(userId)),
  );
  return { cooldowns, kitClaims, daily, combatLocks, serverClaims: 0, userId: String(userId), all: false };
}

export function clearAllCooldowns({ guildId }) {
  const db = getDb();
  const cooldowns = changes(db.prepare('DELETE FROM player_cooldowns WHERE guild_id = ?').run(String(guildId)));
  const kitClaims = changes(db.prepare('DELETE FROM kit_claims WHERE guild_id = ?').run(String(guildId)));
  const daily = resetDaily(guildId);
  const combatLocks = changes(db.prepare('DELETE FROM combat_state WHERE guild_id = ?').run(String(guildId)));
  const serverClaims = clearServerClaims(guildId);
  return { cooldowns, kitClaims, daily, combatLocks, serverClaims, userId: null, all: true };
}

export function clearCooldowns({ guildId, userId = null, all = false }) {
  if (all) return clearAllCooldowns({ guildId });
  if (!userId) throw new Error('Pick a player or choose all players.');
  return clearPlayerCooldowns({ guildId, userId });
}

export function cooldownSummary(result) {
  const parts = [
    `**${result.cooldowns}** shared cooldown(s)`,
    `**${result.kitClaims}** kit claim(s)`,
    `**${result.daily}** daily reward timer(s)`,
    `**${result.combatLocks ?? 0}** Combat Lock(s)`,
  ];
  if (result.all) parts.push(`**${result.serverClaims}** server kit cooldown(s)`);
  return parts.join(', ');
}
