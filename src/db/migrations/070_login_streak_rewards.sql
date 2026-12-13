-- Login streak rewards: one row per guild, player, milestone and streak run.
-- The primary key stops a second grant when the same run is checked again.
CREATE TABLE IF NOT EXISTS login_streak_rewards (
  guild_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  milestone   INTEGER NOT NULL,
  streak_start TEXT NOT NULL,
  granted_at  INTEGER NOT NULL,
  payload     TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (guild_id, user_id, milestone, streak_start)
);

CREATE INDEX IF NOT EXISTS idx_login_streak_rewards_user
  ON login_streak_rewards (guild_id, user_id, granted_at DESC);
