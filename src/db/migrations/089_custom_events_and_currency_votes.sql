-- Custom server events (Node Pyramid, Bridge Building, Gun Game, Docked Cargo)
-- and the server vote required to remove minted currency.

CREATE TABLE IF NOT EXISTS custom_event_configs (
  guild_id         TEXT NOT NULL,
  event_type       TEXT NOT NULL,
  enabled          INTEGER NOT NULL DEFAULT 1,
  prize            INTEGER NOT NULL DEFAULT 0,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  radius           REAL NOT NULL DEFAULT 10,
  channel_id       TEXT,
  center_x         REAL,
  center_y         REAL,
  center_z         REAL,
  start_x          REAL,
  start_y          REAL,
  start_z          REAL,
  finish_x         REAL,
  finish_y         REAL,
  finish_z         REAL,
  options          TEXT NOT NULL DEFAULT '{}',
  updated_at       INTEGER NOT NULL,
  PRIMARY KEY (guild_id, event_type)
);

CREATE TABLE IF NOT EXISTS custom_events (
  id               TEXT PRIMARY KEY,
  guild_id         TEXT NOT NULL,
  event_type       TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'running',
  channel_id       TEXT,
  prize            INTEGER NOT NULL DEFAULT 0,
  duration_minutes INTEGER NOT NULL DEFAULT 30,
  started_at       INTEGER NOT NULL,
  started_by       TEXT,
  ends_at          INTEGER,
  winner_id        TEXT,
  created_at       INTEGER NOT NULL,
  ended_at         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_custom_events_guild_status
  ON custom_events (guild_id, status, started_at DESC);

CREATE TABLE IF NOT EXISTS custom_event_participants (
  event_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  joined_at   INTEGER NOT NULL,
  finished_at INTEGER,
  PRIMARY KEY (event_id, user_id)
);

CREATE TABLE IF NOT EXISTS custom_event_signups (
  guild_id   TEXT NOT NULL,
  event_type TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  joined_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, event_type, user_id)
);

CREATE TABLE IF NOT EXISTS currency_removal_votes (
  id         TEXT PRIMARY KEY,
  guild_id   TEXT NOT NULL,
  started_by TEXT NOT NULL,
  channel_id TEXT,
  status     TEXT NOT NULL DEFAULT 'open',
  started_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ended_at   INTEGER,
  yes_votes  INTEGER NOT NULL DEFAULT 0,
  no_votes   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_currency_votes_guild_status
  ON currency_removal_votes (guild_id, status);

CREATE TABLE IF NOT EXISTS currency_removal_ballots (
  vote_id    TEXT NOT NULL,
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  choice     TEXT NOT NULL CHECK (choice IN ('yes', 'no')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (vote_id, user_id)
);
