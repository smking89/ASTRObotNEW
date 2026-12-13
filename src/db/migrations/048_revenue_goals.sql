-- Money goals the bot owner sets. Scope is 'bot' for platform revenue; the
-- column is there so a guild can also track its own shop revenue later.
CREATE TABLE IF NOT EXISTS revenue_goals (
  scope       TEXT NOT NULL,
  period      TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT,
  PRIMARY KEY (scope, period)
);
