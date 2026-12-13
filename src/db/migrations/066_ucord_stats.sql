-- UCORD Phase 4: verified player stats with a wipe and a lifetime layer.
CREATE TABLE IF NOT EXISTS ucord_player_stats (
  guild_id       TEXT NOT NULL,
  server_id      TEXT,
  layer          TEXT NOT NULL CHECK (layer IN ('wipe', 'lifetime')),
  player_key     TEXT NOT NULL,
  player_name    TEXT NOT NULL,
  wipe_key       TEXT,
  kills          INTEGER NOT NULL DEFAULT 0,
  deaths         INTEGER NOT NULL DEFAULT 0,
  joins          INTEGER NOT NULL DEFAULT 0,
  leaves         INTEGER NOT NULL DEFAULT 0,
  streak         INTEGER NOT NULL DEFAULT 0,
  best_streak    INTEGER NOT NULL DEFAULT 0,
  raid_events    INTEGER NOT NULL DEFAULT 0,
  world_events   INTEGER NOT NULL DEFAULT 0,
  admin_events   INTEGER NOT NULL DEFAULT 0,
  first_at       INTEGER,
  last_at        INTEGER,
  updated_at     INTEGER NOT NULL,
  PRIMARY KEY (guild_id, layer, player_key)
);

CREATE INDEX IF NOT EXISTS idx_ucord_stats_board
  ON ucord_player_stats (guild_id, layer, kills DESC);

-- A finished wipe keeps its totals, so lifetime rows survive a reset.
CREATE TABLE IF NOT EXISTS ucord_wipe_summaries (
  id          TEXT PRIMARY KEY,
  guild_id    TEXT NOT NULL,
  wipe_key    TEXT NOT NULL,
  ended_at    INTEGER NOT NULL,
  players     INTEGER NOT NULL DEFAULT 0,
  payload     TEXT NOT NULL DEFAULT '[]',
  created_at  INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ucord_wipe_summary_once
  ON ucord_wipe_summaries (guild_id, wipe_key);

-- One row per rewarded event. The key is the dedupe guard for payouts.
CREATE TABLE IF NOT EXISTS ucord_reward_log (
  event_id    TEXT PRIMARY KEY,
  guild_id    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  amount      INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ucord_reward_guild ON ucord_reward_log (guild_id, created_at DESC);

-- The wipe key the stats currently follow, so a new wipe is noticed once.
CREATE TABLE IF NOT EXISTS ucord_state (
  guild_id    TEXT PRIMARY KEY,
  wipe_key    TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);
