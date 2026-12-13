-- UCORD normalized events. One row per verified event, keyed for dedupe.
CREATE TABLE IF NOT EXISTS ucord_events (
  event_id           TEXT PRIMARY KEY,
  guild_id           TEXT NOT NULL,
  server_id          TEXT,
  provider           TEXT NOT NULL,
  event_type         TEXT NOT NULL,
  event_source       TEXT NOT NULL,
  verification       TEXT NOT NULL,
  confidence         REAL NOT NULL DEFAULT 1,
  player_id          TEXT,
  player_name        TEXT,
  target_player_id   TEXT,
  target_player_name TEXT,
  occurred_at        INTEGER NOT NULL,
  received_at        INTEGER NOT NULL,
  payload            TEXT NOT NULL DEFAULT '{}'
);

CREATE INDEX IF NOT EXISTS idx_ucord_events_guild ON ucord_events (guild_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_ucord_events_server ON ucord_events (server_id, occurred_at DESC);
CREATE INDEX IF NOT EXISTS idx_ucord_events_type ON ucord_events (guild_id, event_type, occurred_at DESC);
