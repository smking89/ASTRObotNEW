-- 1-year history and server timeline. One table holds both server records
-- (user_id NULL) and personal records, so a query can show either view.
CREATE TABLE IF NOT EXISTS history_entries (
  id          TEXT PRIMARY KEY,
  guild_id    TEXT NOT NULL,
  category    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  user_id     TEXT,
  clan_id     TEXT,
  gamertag    TEXT,
  clan_tag    TEXT,
  title       TEXT NOT NULL,
  summary     TEXT NOT NULL,
  value       TEXT,
  occurred_at INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  metadata    TEXT
);

CREATE INDEX IF NOT EXISTS idx_history_guild_time ON history_entries (guild_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_user_time ON history_entries (guild_id, user_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_category ON history_entries (guild_id, category, occurred_at DESC);
