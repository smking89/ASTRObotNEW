-- Multi-shape node spawner zones (stone-ore, metal-ore, sulfur-ore only).

CREATE TABLE IF NOT EXISTS node_zones (
  id                TEXT PRIMARY KEY,
  guild_id          TEXT NOT NULL,
  name              TEXT NOT NULL,
  shape             TEXT NOT NULL,
  size              TEXT NOT NULL DEFAULT 'MEDIUM',
  interval_minutes  INTEGER NOT NULL DEFAULT 60,
  announce_in_chat  INTEGER NOT NULL DEFAULT 1,
  allowed_node_types TEXT NOT NULL DEFAULT '[]',
  anchor_x          REAL NOT NULL,
  anchor_y          REAL NOT NULL,
  anchor_z          REAL NOT NULL,
  enabled           INTEGER NOT NULL DEFAULT 1,
  last_spawn_at     INTEGER NOT NULL DEFAULT 0,
  next_spawn_at     INTEGER,
  spawn_count       INTEGER NOT NULL DEFAULT 0,
  created_by        TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  UNIQUE (guild_id, name)
);
CREATE INDEX IF NOT EXISTS idx_node_zones_guild
  ON node_zones (guild_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_node_zones_due
  ON node_zones (enabled, next_spawn_at);
