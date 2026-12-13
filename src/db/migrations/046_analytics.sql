-- Analytics rollups. Actions are buffered in memory and flushed once a minute,
-- so a button click never writes a row of its own.
CREATE TABLE IF NOT EXISTS analytics_counters (
  guild_id TEXT NOT NULL,
  period   TEXT NOT NULL,
  bucket   INTEGER NOT NULL,
  module   TEXT NOT NULL,
  action   TEXT NOT NULL,
  uses     INTEGER NOT NULL DEFAULT 0,
  users    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (guild_id, period, bucket, module, action)
);

CREATE TABLE IF NOT EXISTS analytics_seen (
  guild_id TEXT NOT NULL,
  day      INTEGER NOT NULL,
  module   TEXT NOT NULL,
  action   TEXT NOT NULL,
  user_id  TEXT NOT NULL,
  PRIMARY KEY (guild_id, day, module, action, user_id)
);

-- One row per RCON population sample (every five minutes).
CREATE TABLE IF NOT EXISTS analytics_samples (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id  TEXT NOT NULL,
  server_id TEXT,
  players   INTEGER NOT NULL DEFAULT 0,
  queue     INTEGER NOT NULL DEFAULT 0,
  linked    INTEGER NOT NULL DEFAULT 0,
  unlinked  INTEGER NOT NULL DEFAULT 0,
  at        INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_analytics_samples_time ON analytics_samples (guild_id, at);
