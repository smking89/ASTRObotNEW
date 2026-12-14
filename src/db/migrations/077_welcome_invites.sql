-- Invite tracking: one row per inviter, one row per tracked join.
CREATE TABLE IF NOT EXISTS invite_stats (
  guild_id     TEXT NOT NULL,
  inviter_id   TEXT NOT NULL,
  joins        INTEGER NOT NULL DEFAULT 0,
  leaves       INTEGER NOT NULL DEFAULT 0,
  updated_at   INTEGER NOT NULL,
  PRIMARY KEY (guild_id, inviter_id)
);

CREATE TABLE IF NOT EXISTS invite_joins (
  id          TEXT PRIMARY KEY,
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  inviter_id  TEXT,
  code        TEXT,
  joined_at   INTEGER NOT NULL,
  left_at     INTEGER
);

CREATE INDEX IF NOT EXISTS idx_invite_joins_user ON invite_joins (guild_id, user_id, joined_at DESC);

-- Last seen use count per invite code, used to find the invite a join came from.
CREATE TABLE IF NOT EXISTS invite_snapshots (
  guild_id    TEXT NOT NULL,
  code        TEXT NOT NULL,
  uses        INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, code)
);

-- A code turns the Borderwall button into a real challenge. Old rows keep a
-- NULL code and still accept the one-button flow until they expire.
ALTER TABLE onboarding_verifications ADD COLUMN code TEXT;
ALTER TABLE onboarding_verifications ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
