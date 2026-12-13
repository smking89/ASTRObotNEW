-- Partner board. A server owner posts an offer with terms; another owner
-- accepts it. A guild may hold several partnerships.
CREATE TABLE IF NOT EXISTS partner_offers (
  id              TEXT PRIMARY KEY,
  guild_id        TEXT NOT NULL,
  owner_id        TEXT NOT NULL,
  server_name     TEXT NOT NULL,
  population      INTEGER NOT NULL DEFAULT 0,
  queue           INTEGER NOT NULL DEFAULT 0,
  requirements    TEXT NOT NULL DEFAULT '',
  duration        TEXT NOT NULL,
  currency_mode   TEXT NOT NULL,
  kits            TEXT NOT NULL DEFAULT '[]',
  role_name       TEXT,
  min_minutes     INTEGER NOT NULL DEFAULT 60,
  status          TEXT NOT NULL DEFAULT 'open',
  partner_guild_id TEXT,
  accepted_by     TEXT,
  accepted_at     INTEGER,
  board_channel_id TEXT,
  board_message_id TEXT,
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_partner_offers_status ON partner_offers (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_partner_offers_guild ON partner_offers (guild_id, created_at DESC);
