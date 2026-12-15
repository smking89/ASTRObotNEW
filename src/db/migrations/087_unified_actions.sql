-- Shared cooldowns, Combat Lock state, Dial-A-Ride sessions and team summon requests.
CREATE TABLE IF NOT EXISTS player_cooldowns (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  action_key TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, action_key)
);

CREATE INDEX IF NOT EXISTS idx_player_cooldowns_expiry
  ON player_cooldowns (expires_at);

CREATE TABLE IF NOT EXISTS combat_state (
  guild_id     TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  locked_until INTEGER NOT NULL,
  reason       TEXT,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE VIEW IF NOT EXISTS combat_locks AS
  SELECT guild_id, user_id, locked_until, reason, updated_at FROM combat_state;

CREATE TABLE IF NOT EXISTS dial_a_ride_sessions (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE TABLE IF NOT EXISTS teleport_summon_requests (
  id           TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  from_user_id TEXT NOT NULL,
  to_user_id   TEXT NOT NULL,
  expires_at   INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending',
  resolved_at  INTEGER
);
