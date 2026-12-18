import { getDb } from '../index.js';
import { createLogger } from '../../core/logger.js';

const log = createLogger('db:admin-scope');

/** Defaults for a guild/server that has no Admin Scope row yet. */
export const ADMIN_SCOPE_DEFAULTS = Object.freeze({
  guild_id: null,
  server_id: 'default',
  enabled: false,
  restricted_items: [],
  restricted_kits: [],
  smart_kit_guard: true,
  punishment_type: 'block',
  tempban_duration_seconds: 86400,
  target_scope: 'staff_only',
  inventory_cleanup_mode: 'item_only',
  strip_staff_roles: false,
  revoke_ingame_auth: false,
  log_channel_id: null,
  dm_owner: true,
  native_item_ban: false,
  corpse_cleanup: false,
  discord_ban_message: false,
  ingame_ban_message: false,
});

const BOOLEAN_COLUMNS = Object.freeze([
  'enabled',
  'smart_kit_guard',
  'strip_staff_roles',
  'revoke_ingame_auth',
  'dm_owner',
  'native_item_ban',
  'corpse_cleanup',
  'discord_ban_message',
  'ingame_ban_message',
]);

const JSON_COLUMNS = Object.freeze(['restricted_items', 'restricted_kits']);

function parseJsonArray(value) {
  try {
    const parsed = JSON.parse(value ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return [...new Set(parsed.map((entry) => String(entry ?? '').trim()).filter(Boolean))];
  } catch {
    return [];
  }
}

function normalizeStringList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((entry) => String(entry ?? '').trim()).filter(Boolean))];
}

function parseBoolean(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

export function normalizeAdminScopeRow(row, { guildId = null, serverId = 'default' } = {}) {
  if (!row) {
    return {
      ...ADMIN_SCOPE_DEFAULTS,
      guild_id: guildId ?? null,
      server_id: serverId ?? 'default',
      restricted_items: [],
      restricted_kits: [],
    };
  }
  return {
    guild_id: String(row.guild_id),
    server_id: String(row.server_id ?? 'default'),
    enabled: parseBoolean(row.enabled),
    restricted_items: parseJsonArray(row.restricted_items),
    restricted_kits: parseJsonArray(row.restricted_kits),
    smart_kit_guard: parseBoolean(row.smart_kit_guard),
    punishment_type: ['block', 'kick', 'tempban', 'permban'].includes(row.punishment_type)
      ? row.punishment_type
      : 'block',
    tempban_duration_seconds: Math.max(1, Math.trunc(Number(row.tempban_duration_seconds) || 86400)),
    target_scope: ['staff_only', 'both'].includes(row.target_scope) ? row.target_scope : 'staff_only',
    inventory_cleanup_mode: ['off', 'item_only', 'full_wipe'].includes(row.inventory_cleanup_mode)
      ? row.inventory_cleanup_mode
      : 'item_only',
    strip_staff_roles: parseBoolean(row.strip_staff_roles),
    revoke_ingame_auth: parseBoolean(row.revoke_ingame_auth),
    log_channel_id: row.log_channel_id ? String(row.log_channel_id) : null,
    dm_owner: parseBoolean(row.dm_owner),
    native_item_ban: parseBoolean(row.native_item_ban),
    corpse_cleanup: parseBoolean(row.corpse_cleanup),
    discord_ban_message: parseBoolean(row.discord_ban_message),
    ingame_ban_message: parseBoolean(row.ingame_ban_message),
    created_at: Number(row.created_at ?? 0),
    updated_at: Number(row.updated_at ?? 0),
  };
}

/** Resolves a guild's default server id when no server id is supplied. */
export function resolveAdminScopeServerId(guildId, serverId = null) {
  if (serverId) return String(serverId);
  if (!guildId) return 'default';
  const row = getDb()
    .prepare('SELECT id FROM servers WHERE guild_id = ? ORDER BY created_at ASC LIMIT 1')
    .get(String(guildId));
  return row?.id ? String(row.id) : 'default';
}

/**
 * Config for the requested server, with a guild fallback so a config saved on
 * one server still protects every server in the guild.
 */
export function getAdminScopeConfig(guildId, serverId = null) {
  if (!guildId) return normalizeAdminScopeRow(null, { serverId: serverId ?? 'default' });
  const db = getDb();
  const requested = serverId ? String(serverId) : resolveAdminScopeServerId(guildId, null);
  let row = db
    .prepare('SELECT * FROM admin_scope_configs WHERE guild_id = ? AND server_id = ?')
    .get(String(guildId), requested);
  if (!row && serverId) {
    row = db
      .prepare(
        `SELECT * FROM admin_scope_configs
          WHERE guild_id = ?
          ORDER BY CASE WHEN server_id = 'default' THEN 1 ELSE 0 END, updated_at DESC
          LIMIT 1`,
      )
      .get(String(guildId));
  }
  if (!row) {
    row = db
      .prepare(
        `SELECT * FROM admin_scope_configs
          WHERE guild_id = ?
          ORDER BY updated_at DESC LIMIT 1`,
      )
      .get(String(guildId));
  }
  return normalizeAdminScopeRow(row, { guildId, serverId: requested });
}

const ALLOWED_COLUMNS = new Set([
  'enabled',
  'restricted_items',
  'restricted_kits',
  'smart_kit_guard',
  'punishment_type',
  'tempban_duration_seconds',
  'target_scope',
  'inventory_cleanup_mode',
  'strip_staff_roles',
  'revoke_ingame_auth',
  'log_channel_id',
  'dm_owner',
  'native_item_ban',
  'corpse_cleanup',
  'discord_ban_message',
  'ingame_ban_message',
]);

function normalizePatchValue(key, value) {
  if (key === 'restricted_items' || key === 'restricted_kits') {
    return JSON.stringify(normalizeStringList(value));
  }
  if (BOOLEAN_COLUMNS.includes(key)) return parseBoolean(value) ? 1 : 0;
  if (key === 'punishment_type') {
    return ['block', 'kick', 'tempban', 'permban'].includes(value) ? value : 'block';
  }
  if (key === 'target_scope') return ['staff_only', 'both'].includes(value) ? value : 'staff_only';
  if (key === 'inventory_cleanup_mode') {
    return ['off', 'item_only', 'full_wipe'].includes(value) ? value : 'item_only';
  }
  if (key === 'tempban_duration_seconds') {
    return Math.max(1, Math.trunc(Number(value) || 86400));
  }
  if (key === 'log_channel_id') {
    const text = String(value ?? '').trim();
    return text || null;
  }
  return value;
}

/** Writes only the supplied fields and returns the complete saved config. */
export function saveAdminScopeConfig(guildId, patch = {}, { serverId = null } = {}) {
  const resolvedServerId = resolveAdminScopeServerId(guildId, serverId);
  const db = getDb();
  const existing = db
    .prepare('SELECT * FROM admin_scope_configs WHERE guild_id = ? AND server_id = ?')
    .get(String(guildId), resolvedServerId);
  // Start from the effective config so saving one field on a server row
  // inherits a guild fallback row instead of resetting the blacklist.
  const base = getAdminScopeConfig(guildId, resolvedServerId);
  const next = { ...base };
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (!ALLOWED_COLUMNS.has(key)) continue;
    next[key] = normalizePatchValue(key, value);
  }
  if (patch && 'restricted_items' in patch) next.restricted_items = normalizeStringList(patch.restricted_items);
  if (patch && 'restricted_kits' in patch) next.restricted_kits = normalizeStringList(patch.restricted_kits);

  const now = Date.now();
  const columns = [
    'guild_id',
    'server_id',
    'enabled',
    'restricted_items',
    'restricted_kits',
    'smart_kit_guard',
    'punishment_type',
    'tempban_duration_seconds',
    'target_scope',
    'inventory_cleanup_mode',
    'strip_staff_roles',
    'revoke_ingame_auth',
    'log_channel_id',
    'dm_owner',
    'native_item_ban',
    'corpse_cleanup',
    'discord_ban_message',
    'ingame_ban_message',
    'created_at',
    'updated_at',
  ];
  const values = [
    String(guildId),
    resolvedServerId,
    next.enabled ? 1 : 0,
    JSON.stringify(normalizeStringList(next.restricted_items)),
    JSON.stringify(normalizeStringList(next.restricted_kits)),
    next.smart_kit_guard ? 1 : 0,
    next.punishment_type,
    Math.max(1, Math.trunc(Number(next.tempban_duration_seconds) || 86400)),
    next.target_scope,
    next.inventory_cleanup_mode,
    next.strip_staff_roles ? 1 : 0,
    next.revoke_ingame_auth ? 1 : 0,
    next.log_channel_id ?? null,
    next.dm_owner ? 1 : 0,
    next.native_item_ban ? 1 : 0,
    next.corpse_cleanup ? 1 : 0,
    next.discord_ban_message ? 1 : 0,
    next.ingame_ban_message ? 1 : 0,
    Number(existing?.created_at ?? base.created_at ?? now),
    now,
  ];
  try {
    db.prepare(
      `INSERT INTO admin_scope_configs (${columns.join(', ')})
       VALUES (${columns.map(() => '?').join(', ')})
       ON CONFLICT(guild_id, server_id) DO UPDATE SET
         enabled = excluded.enabled,
         restricted_items = excluded.restricted_items,
         restricted_kits = excluded.restricted_kits,
         smart_kit_guard = excluded.smart_kit_guard,
         punishment_type = excluded.punishment_type,
         tempban_duration_seconds = excluded.tempban_duration_seconds,
         target_scope = excluded.target_scope,
         inventory_cleanup_mode = excluded.inventory_cleanup_mode,
         strip_staff_roles = excluded.strip_staff_roles,
         revoke_ingame_auth = excluded.revoke_ingame_auth,
         log_channel_id = excluded.log_channel_id,
         dm_owner = excluded.dm_owner,
         native_item_ban = excluded.native_item_ban,
         corpse_cleanup = excluded.corpse_cleanup,
         discord_ban_message = excluded.discord_ban_message,
         ingame_ban_message = excluded.ingame_ban_message,
         updated_at = excluded.updated_at`,
    ).run(...values);
  } catch (error) {
    log.warn(`Could not save Admin Scope config for ${guildId}/${resolvedServerId}: ${error.message}`);
    throw error;
  }
  return getAdminScopeConfig(guildId, resolvedServerId);
}

export function createAdminScopeTempban({
  caseId = null,
  guildId,
  serverId,
  playerId,
  kobaId = null,
  discordId = null,
  expiresAt,
  now = Date.now(),
}) {
  const info = getDb()
    .prepare(
      `INSERT INTO admin_scope_tempbans
         (case_id, guild_id, server_id, player_id, koba_id, discord_id, expires_at, unbanned, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    )
    .run(
      caseId,
      String(guildId),
      String(serverId),
      String(playerId),
      kobaId ?? null,
      discordId ?? null,
      Number(expiresAt),
      Number(now),
    );
  return getDb().prepare('SELECT * FROM admin_scope_tempbans WHERE id = ?').get(Number(info.lastInsertRowid));
}

export function dueAdminScopeTempbans(now = Date.now()) {
  return getDb()
    .prepare(
      `SELECT * FROM admin_scope_tempbans
        WHERE unbanned = 0 AND expires_at <= ?
        ORDER BY expires_at ASC`,
    )
    .all(Number(now));
}

export function markAdminScopeTempbanUnbanned(id, now = Date.now()) {
  getDb()
    .prepare('UPDATE admin_scope_tempbans SET unbanned = 1 WHERE id = ?')
    .run(Number(id));
  return getDb().prepare('SELECT * FROM admin_scope_tempbans WHERE id = ?').get(Number(id)) ?? null;
}

export function listAdminScopeTempbans(guildId, { activeOnly = false } = {}) {
  if (activeOnly) {
    return getDb()
      .prepare(
        `SELECT * FROM admin_scope_tempbans
          WHERE guild_id = ? AND unbanned = 0 AND expires_at > ?
          ORDER BY expires_at ASC`,
      )
      .all(String(guildId), Date.now());
  }
  return getDb()
    .prepare('SELECT * FROM admin_scope_tempbans WHERE guild_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(String(guildId));
}

export function insertAdminScopeLog(entry) {
  const now = Number(entry.created_at ?? Date.now());
  const json = (value) => JSON.stringify(value ?? {});
  getDb()
    .prepare(
      `INSERT INTO admin_scope_logs
         (case_id, guild_id, server_id, violation_type, item_shortname, kit_name, quantity,
          source, detection_phase, blocked_pre_spawn, staff_violator, recipient, enforcement,
          raw_line, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      String(entry.case_id),
      String(entry.guild_id),
      entry.server_id ? String(entry.server_id) : null,
      String(entry.violation_type ?? 'item'),
      entry.item_shortname ?? null,
      entry.kit_name ?? null,
      Math.max(0, Math.trunc(Number(entry.quantity) || 0)),
      String(entry.source ?? 'AstroBot Command'),
      String(entry.detection_phase ?? 'Blocked Pre-Spawn'),
      entry.blocked_pre_spawn ? 1 : 0,
      json(entry.staff_violator),
      json(entry.recipient),
      json(entry.enforcement),
      entry.raw_line ? String(entry.raw_line).slice(0, 1000) : null,
      now,
    );
  return getAdminScopeLog(entry.case_id);
}

export function getAdminScopeLog(caseId) {
  const row = getDb()
    .prepare('SELECT * FROM admin_scope_logs WHERE case_id = ?')
    .get(String(caseId));
  if (!row) return null;
  try {
    return {
      ...row,
      blocked_pre_spawn: parseBoolean(row.blocked_pre_spawn),
      staff_violator: JSON.parse(row.staff_violator ?? '{}'),
      recipient: JSON.parse(row.recipient ?? '{}'),
      enforcement: JSON.parse(row.enforcement ?? '{}'),
    };
  } catch {
    return row;
  }
}

export function listAdminScopeLogs(guildId, limit = 20) {
  return getDb()
    .prepare('SELECT * FROM admin_scope_logs WHERE guild_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(String(guildId), Math.min(100, Math.max(1, Number(limit) || 20)))
    .map((row) => {
      try {
        return {
          ...row,
          blocked_pre_spawn: parseBoolean(row.blocked_pre_spawn),
          staff_violator: JSON.parse(row.staff_violator ?? '{}'),
          recipient: JSON.parse(row.recipient ?? '{}'),
          enforcement: JSON.parse(row.enforcement ?? '{}'),
        };
      } catch {
        return row;
      }
    });
}
