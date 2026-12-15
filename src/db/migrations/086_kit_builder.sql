-- Visual Kit Builder drafts and saved guild kit-card themes.
CREATE TABLE IF NOT EXISTS kit_builder_drafts (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  payload    TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS kit_builder_themes (
  guild_id   TEXT PRIMARY KEY,
  theme      TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);
