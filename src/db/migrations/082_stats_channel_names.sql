-- Live stats channels carry only the counts in their name ("🌐 10｜⏰ 3"), so
-- the word "players-queue" is gone after the first rename. This row keeps the
-- channel id, its scope and its old label, so the loop still knows the channel.
CREATE TABLE IF NOT EXISTS stats_channel_names (
  channel_id   TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  scope        TEXT NOT NULL,
  base         TEXT,
  updated_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stats_channel_names_guild ON stats_channel_names (guild_id, scope);
