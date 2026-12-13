-- Preview health history and one-alert-per-day state.
CREATE TABLE IF NOT EXISTS preview_health_runs (
  guild_id TEXT PRIMARY KEY,
  checked_at INTEGER NOT NULL,
  issue_count INTEGER NOT NULL,
  auto_fixed INTEGER NOT NULL DEFAULT 0,
  issues TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS preview_health_alerts (
  guild_id TEXT PRIMARY KEY,
  last_sent_at INTEGER NOT NULL,
  issue_hash TEXT NOT NULL
);
