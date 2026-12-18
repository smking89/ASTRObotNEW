-- Admin Scope anti-admin-abuse configuration, active temp-bans and audit logs.
CREATE TABLE IF NOT EXISTS admin_scope_configs (
  guild_id                TEXT NOT NULL,
  server_id               TEXT NOT NULL DEFAULT 'default',
  enabled                 INTEGER NOT NULL DEFAULT 0,
  restricted_items        TEXT NOT NULL DEFAULT '[]',
  restricted_kits         TEXT NOT NULL DEFAULT '[]',
  smart_kit_guard         INTEGER NOT NULL DEFAULT 1,
  punishment_type         TEXT NOT NULL DEFAULT 'block'
                          CHECK (punishment_type IN ('block', 'kick', 'tempban', 'permban')),
  tempban_duration_seconds INTEGER NOT NULL DEFAULT 86400,
  target_scope            TEXT NOT NULL DEFAULT 'staff_only'
                          CHECK (target_scope IN ('staff_only', 'both')),
  inventory_cleanup_mode  TEXT NOT NULL DEFAULT 'item_only'
                          CHECK (inventory_cleanup_mode IN ('off', 'item_only', 'full_wipe')),
  strip_staff_roles       INTEGER NOT NULL DEFAULT 0,
  revoke_ingame_auth      INTEGER NOT NULL DEFAULT 0,
  log_channel_id          TEXT,
  dm_owner                INTEGER NOT NULL DEFAULT 1,
  native_item_ban         INTEGER NOT NULL DEFAULT 0,
  corpse_cleanup          INTEGER NOT NULL DEFAULT 0,
  created_at              INTEGER NOT NULL DEFAULT 0,
  updated_at              INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, server_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_scope_configs_guild
  ON admin_scope_configs (guild_id);

CREATE TABLE IF NOT EXISTS admin_scope_tempbans (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id    TEXT,
  guild_id   TEXT NOT NULL,
  server_id  TEXT NOT NULL,
  player_id  TEXT NOT NULL,
  koba_id    TEXT,
  discord_id TEXT,
  expires_at INTEGER NOT NULL,
  unbanned   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_scope_tempbans_due
  ON admin_scope_tempbans (unbanned, expires_at);

CREATE TABLE IF NOT EXISTS admin_scope_logs (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id           TEXT NOT NULL UNIQUE,
  guild_id          TEXT NOT NULL,
  server_id         TEXT,
  violation_type    TEXT NOT NULL,
  item_shortname    TEXT,
  kit_name          TEXT,
  quantity          INTEGER NOT NULL DEFAULT 0,
  source            TEXT NOT NULL,
  detection_phase   TEXT NOT NULL,
  blocked_pre_spawn INTEGER NOT NULL DEFAULT 1,
  staff_violator    TEXT NOT NULL DEFAULT '{}',
  recipient         TEXT NOT NULL DEFAULT '{}',
  enforcement       TEXT NOT NULL DEFAULT '{}',
  raw_line          TEXT,
  created_at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_scope_logs_guild
  ON admin_scope_logs (guild_id, created_at DESC);
