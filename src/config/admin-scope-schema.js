/**
 * Single Admin Scope configuration schema.
 *
 * Defaults, row parsing, patch validation and SQL column lists all come from
 * this table so adding a field only needs one edit.
 */

export const ADMIN_SCOPE_PUNISHMENT_LABELS = Object.freeze({
  block: 'Log & Block Only',
  kick: 'Kick',
  tempban: 'Temp-Ban',
  permban: 'Permanent Ban',
});

export const ADMIN_SCOPE_TARGET_LABELS = Object.freeze({
  staff_only: 'Staff Violator Only',
  both: 'Both (Staff Violator + Recipient)',
});

/**
 * Inventory cleanup labels. The schema default is `off`.
 * `item_only` runs `inventory.clearitemfromplayers`, so it strips the restricted
 * item from every player on the server, not only the recipient.
 * `full_wipe` clears the recipient's inventory.
 */
export const ADMIN_SCOPE_CLEANUP_LABELS = Object.freeze({
  off: 'Off',
  item_only: 'Strip Banned Item (All Players)',
  full_wipe: 'Full Recipient Inventory Wipe',
});

export const ADMIN_SCOPE_FIELDS = Object.freeze({
  enabled: { type: 'boolean', default: false },
  restricted_items: { type: 'list', default: [] },
  restricted_kits: { type: 'list', default: [] },
  smart_kit_guard: { type: 'boolean', default: true },
  punishment_type: { type: 'enum', values: Object.keys(ADMIN_SCOPE_PUNISHMENT_LABELS), default: 'block' },
  tempban_duration_seconds: { type: 'positiveInt', default: 86400 },
  target_scope: { type: 'enum', values: Object.keys(ADMIN_SCOPE_TARGET_LABELS), default: 'staff_only' },
  inventory_cleanup_mode: { type: 'enum', values: Object.keys(ADMIN_SCOPE_CLEANUP_LABELS), default: 'off' },
  strip_staff_roles: { type: 'boolean', default: false },
  revoke_ingame_auth: { type: 'boolean', default: false },
  log_channel_id: { type: 'nullableString', default: null },
  dm_owner: { type: 'boolean', default: true },
  native_item_ban: { type: 'boolean', default: false },
  corpse_cleanup: { type: 'boolean', default: false },
  discord_ban_message: { type: 'boolean', default: false },
  ingame_ban_message: { type: 'boolean', default: false },
});

export const ADMIN_SCOPE_FIELD_KEYS = Object.freeze(Object.keys(ADMIN_SCOPE_FIELDS));

function cloneDefault(value) {
  return Array.isArray(value) ? [...value] : value;
}

function parseBoolean(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function normalizeList(value) {
  let source = value;
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch {
      source = [];
    }
  }
  if (!Array.isArray(source)) return [];
  return [...new Set(source.map((entry) => String(entry ?? '').trim()).filter(Boolean))];
}

/** Returns the normalized runtime value for one Admin Scope field. */
export function normalizeAdminScopeValue(key, value) {
  const field = ADMIN_SCOPE_FIELDS[key];
  if (!field) return value;
  if (field.type === 'boolean') return parseBoolean(value);
  if (field.type === 'list') return normalizeList(value);
  if (field.type === 'enum') return field.values.includes(value) ? value : field.default;
  if (field.type === 'positiveInt') {
    return Math.max(1, Math.trunc(Number(value) || field.default));
  }
  if (field.type === 'nullableString') {
    const text = String(value ?? '').trim();
    return text || null;
  }
  return value;
}

/** Returns default runtime config values for every field. */
export function adminScopeDefaultValues() {
  const values = {};
  for (const key of ADMIN_SCOPE_FIELD_KEYS) values[key] = cloneDefault(ADMIN_SCOPE_FIELDS[key].default);
  return values;
}

/** Converts one runtime value to its SQLite column value. */
export function adminScopeColumnValue(key, value) {
  const field = ADMIN_SCOPE_FIELDS[key];
  const normalized = normalizeAdminScopeValue(key, value);
  if (field.type === 'boolean') return normalized ? 1 : 0;
  if (field.type === 'list') return JSON.stringify(normalized);
  return normalized;
}
