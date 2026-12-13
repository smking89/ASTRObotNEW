-- UCORD Phase 7: raid history and world-event counters from confirmed lines.
-- UCORD Phase 8: one automation run per guild, rule and event, plus a cooldown
-- stamp per rule and server so a fast raid cannot flood a channel.
CREATE TABLE IF NOT EXISTS ucord_raid_history (
  id            TEXT PRIMARY KEY,
  guild_id      TEXT NOT NULL,
  server_id     TEXT,
  event_id      TEXT NOT NULL UNIQUE,
  player_name   TEXT,
  target_name   TEXT,
  damage        INTEGER,
  structure     TEXT,
  grid          TEXT,
  owner_online  INTEGER,
  occurred_at   INTEGER NOT NULL,
  received_at   INTEGER NOT NULL,
  payload       TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_ucord_raid_guild_time
  ON ucord_raid_history (guild_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS ucord_world_events (
  id            TEXT PRIMARY KEY,
  guild_id      TEXT NOT NULL,
  server_id     TEXT,
  event_id      TEXT NOT NULL UNIQUE,
  subject       TEXT,
  occurred_at   INTEGER NOT NULL,
  received_at   INTEGER NOT NULL,
  payload       TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_ucord_world_guild_time
  ON ucord_world_events (guild_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS ucord_automation_runs (
  guild_id   TEXT NOT NULL,
  rule_id    TEXT NOT NULL,
  event_id   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, rule_id, event_id)
);

CREATE TABLE IF NOT EXISTS ucord_automation_cooldowns (
  guild_id TEXT NOT NULL,
  rule_id  TEXT NOT NULL,
  scope    TEXT NOT NULL DEFAULT '',
  last_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, rule_id, scope)
);
