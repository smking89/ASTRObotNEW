-- One reminder per player, run and milestone. The key stops a second direct
-- message on every sweep; the run start lets a new streak earn it again.
CREATE TABLE IF NOT EXISTS login_streak_reminders (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  milestone INTEGER NOT NULL,
  streak_start TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, milestone, streak_start)
);
