-- 1v1 challenge escrow. The challenges themselves live in memory, but the
-- stake is taken from the wallet at creation, so a restart used to destroy it.
-- One row per challenge lets the housekeeping sweep refund any escrow that the
-- previous process left behind, and closes accepted duels that never finish.
CREATE TABLE IF NOT EXISTS challenges (
  id             TEXT PRIMARY KEY,
  guild_id       TEXT NOT NULL,
  channel_id     TEXT,
  challenger_id  TEXT NOT NULL,
  opponent_id    TEXT NOT NULL,
  wager          INTEGER NOT NULL,
  game           TEXT,
  status         TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  expires_at     INTEGER NOT NULL,
  accepted_at    INTEGER,
  closed_at      INTEGER,
  winner_id      TEXT
);

CREATE INDEX IF NOT EXISTS idx_challenges_status ON challenges (status, expires_at);
CREATE INDEX IF NOT EXISTS idx_challenges_guild ON challenges (guild_id, status);
