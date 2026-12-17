-- Shared KOBA PvP/PvE event store, entity observations and Quick Chat audit.
-- Every row keeps the raw console line so a parser can be improved later.

CREATE TABLE IF NOT EXISTS koba_events (
  event_id          TEXT PRIMARY KEY,
  guild_id          TEXT,
  server_id         TEXT,
  platform          TEXT NOT NULL DEFAULT 'rust_console',
  provider          TEXT NOT NULL DEFAULT 'rcon',
  event_type        TEXT NOT NULL,
  classification    TEXT NOT NULL,
  occurred_at       INTEGER NOT NULL,
  received_at       INTEGER NOT NULL,
  killer_name       TEXT,
  victim_name       TEXT,
  weapon_shortname  TEXT,
  weapon_name       TEXT,
  distance          REAL,
  confidence        TEXT NOT NULL,
  parser_version    TEXT,
  raw_event         TEXT,
  normalized_json   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_koba_events_guild_time ON koba_events (guild_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_koba_events_classification ON koba_events (guild_id, classification, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_koba_events_server ON koba_events (server_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS koba_entity_observations (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT,
  server_id         TEXT,
  raw_entity        TEXT NOT NULL,
  resolved_name     TEXT,
  category          TEXT,
  resolved          INTEGER NOT NULL DEFAULT 0,
  raw_event         TEXT,
  first_seen_at     INTEGER NOT NULL,
  last_seen_at      INTEGER NOT NULL,
  seen_count        INTEGER NOT NULL DEFAULT 1,
  UNIQUE (guild_id, server_id, raw_entity)
);
CREATE INDEX IF NOT EXISTS idx_koba_entities_unresolved ON koba_entity_observations (resolved, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS quick_chat_reward_log (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id          TEXT NOT NULL,
  server_id         TEXT,
  gamertag          TEXT,
  user_id           TEXT,
  trigger_key       TEXT,
  trigger_phrase    TEXT,
  reward_type       TEXT,
  primer_used       INTEGER NOT NULL DEFAULT 0,
  requested_kit     TEXT,
  state             TEXT NOT NULL,
  detail            TEXT,
  raw_message       TEXT,
  occurred_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quick_chat_rewards_guild ON quick_chat_reward_log (guild_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_quick_chat_rewards_player ON quick_chat_reward_log (guild_id, gamertag, occurred_at DESC);
