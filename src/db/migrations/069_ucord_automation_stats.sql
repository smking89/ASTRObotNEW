-- One row per guild and rule: how many alerts were really sent, and when the
-- last one went out. A test alert never writes here.
CREATE TABLE IF NOT EXISTS ucord_automation_stats (
  guild_id     TEXT NOT NULL,
  rule_id      TEXT NOT NULL,
  sent         INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER,
  PRIMARY KEY (guild_id, rule_id)
);
