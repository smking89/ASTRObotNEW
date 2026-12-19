-- Saved Rust world size and seed for each guild, so maps use the real grid.

CREATE TABLE IF NOT EXISTS guild_map_info (
  guild_id   TEXT PRIMARY KEY,
  world_size INTEGER NOT NULL DEFAULT 4000,
  seed       TEXT,
  updated_at INTEGER NOT NULL
);
