-- Login streak retries: a reward part that failed stays on the row and is paid
-- again by the next sweep. `completed_at` is set only when nothing is pending.
ALTER TABLE login_streak_rewards ADD COLUMN delivered TEXT NOT NULL DEFAULT '[]';
ALTER TABLE login_streak_rewards ADD COLUMN pending TEXT NOT NULL DEFAULT '[]';
ALTER TABLE login_streak_rewards ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE login_streak_rewards ADD COLUMN last_attempt_at INTEGER;
ALTER TABLE login_streak_rewards ADD COLUMN completed_at INTEGER;

-- Rows written before this migration were paid once and have no retry data.
UPDATE login_streak_rewards SET completed_at = granted_at WHERE completed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_login_streak_rewards_pending
  ON login_streak_rewards (guild_id, completed_at, last_attempt_at);
