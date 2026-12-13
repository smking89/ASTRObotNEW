-- One row per in-game gift the bot sends. Written before the console command,
-- so a crash or a lost reply leaves a row instead of only a log line.
CREATE TABLE IF NOT EXISTS delivery_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  target TEXT,
  command TEXT NOT NULL,
  status TEXT NOT NULL,
  reply TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_delivery_log_status ON delivery_log (status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_delivery_log_guild ON delivery_log (guild_id, created_at DESC);
