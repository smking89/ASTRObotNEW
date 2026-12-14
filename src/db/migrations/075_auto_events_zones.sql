-- Automatic kill-race events and free-form staff zones.
CREATE TABLE IF NOT EXISTS auto_events (
  id           TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'open',
  channel_id   TEXT,
  message_id   TEXT,
  prize        INTEGER NOT NULL DEFAULT 0,
  started_at   INTEGER NOT NULL,
  join_until   INTEGER NOT NULL,
  ends_at      INTEGER NOT NULL,
  winner_id    TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auto_events_guild ON auto_events (guild_id, status);

CREATE TABLE IF NOT EXISTS auto_event_entries (
  event_id  TEXT NOT NULL,
  user_id   TEXT NOT NULL,
  kills     INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS kill_zones (
  id         TEXT PRIMARY KEY,
  guild_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  mode       TEXT NOT NULL DEFAULT 'safe',
  shape      TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS kill_zones_guild ON kill_zones (guild_id);
