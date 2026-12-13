-- Chat-verified linking.
--
-- /link stores a random quick-chat phrase here. The link is only written when
-- the server reports that same gamertag using that phrase in game, so nobody
-- can claim a gamertag they do not play on.

CREATE TABLE IF NOT EXISTS link_challenges (
  guild_id           TEXT NOT NULL,
  user_id            TEXT NOT NULL,
  platform           TEXT NOT NULL CHECK (platform IN ('xbox', 'playstation')),
  gamertag           TEXT NOT NULL,
  phrase             TEXT NOT NULL,
  application_id     TEXT,
  interaction_token  TEXT,
  channel_id         TEXT,
  created_at         INTEGER NOT NULL,
  expires_at         INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_link_challenges_expiry ON link_challenges(expires_at);
