-- Map Maker plans: saved Rust Console map ideas with size, seed and monuments.

CREATE TABLE IF NOT EXISTS map_maker_plans (
  id            TEXT PRIMARY KEY,
  guild_id      TEXT NOT NULL,
  name          TEXT NOT NULL,
  description   TEXT NOT NULL,
  world_size    INTEGER NOT NULL DEFAULT 4000,
  seed          TEXT NOT NULL,
  host          TEXT NOT NULL DEFAULT 'gportal',
  monuments_json TEXT NOT NULL DEFAULT '[]',
  created_by    TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_map_maker_plans_guild ON map_maker_plans (guild_id, updated_at DESC);
