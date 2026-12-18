-- Custom Zone HUD designs and per-zone assignments. Each guild owns its rows.
CREATE TABLE IF NOT EXISTS zone_hud_templates (
  id                    INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id              TEXT NOT NULL,
  name                  TEXT NOT NULL,
  header_enabled        INTEGER NOT NULL DEFAULT 1,
  header_text           TEXT NOT NULL DEFAULT 'ZONE',
  header_text_color     TEXT NOT NULL DEFAULT '#ffffff',
  header_bg_enabled     INTEGER NOT NULL DEFAULT 0,
  header_bg_color       TEXT NOT NULL DEFAULT '#22c55e',
  header_font_size      INTEGER NOT NULL DEFAULT 100,
  header_bold           INTEGER NOT NULL DEFAULT 1,
  badge_enabled         INTEGER NOT NULL DEFAULT 0,
  badge_text            TEXT NOT NULL DEFAULT '2/3',
  badge_text_color      TEXT NOT NULL DEFAULT '#ffffff',
  badge_bg_color        TEXT NOT NULL DEFAULT '#22c55e',
  badge_bold            INTEGER NOT NULL DEFAULT 1,
  description           TEXT NOT NULL DEFAULT 'Welcome to the zone.',
  description_text_color TEXT NOT NULL DEFAULT '#ffffff',
  description_bold      INTEGER NOT NULL DEFAULT 0,
  description_font_size INTEGER NOT NULL DEFAULT 100,
  label_color           TEXT NOT NULL DEFAULT '#facc15',
  accent_enabled        INTEGER NOT NULL DEFAULT 0,
  accent_color          TEXT NOT NULL DEFAULT '#3b82f6',
  sections_json         TEXT NOT NULL DEFAULT '[]',
  show_chat_message     INTEGER NOT NULL DEFAULT 1,
  created_by            TEXT,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_zone_hud_templates_name
  ON zone_hud_templates (guild_id, name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_zone_hud_templates_guild
  ON zone_hud_templates (guild_id, id);

CREATE TABLE IF NOT EXISTS zone_hud_assignments (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id             TEXT NOT NULL,
  zone_name            TEXT NOT NULL,
  template_id          INTEGER NOT NULL REFERENCES zone_hud_templates(id) ON DELETE CASCADE,
  last_applied_message TEXT,
  last_command         TEXT,
  status               TEXT NOT NULL DEFAULT 'pending',
  last_error           TEXT,
  last_synced_at       INTEGER,
  last_applied_at      INTEGER,
  created_at           INTEGER NOT NULL,
  updated_at           INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_zone_hud_assignments_zone
  ON zone_hud_assignments (guild_id, zone_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_zone_hud_assignments_template
  ON zone_hud_assignments (template_id);

CREATE TABLE IF NOT EXISTS zone_hud_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id   TEXT NOT NULL,
  template_id INTEGER,
  zone_name  TEXT,
  actor_id   TEXT,
  action     TEXT NOT NULL,
  detail     TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_zone_hud_events_guild
  ON zone_hud_events (guild_id, id);
