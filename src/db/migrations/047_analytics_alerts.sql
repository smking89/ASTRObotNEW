-- Last time a recurring analytics alert was posted, so a restart does not send
-- the same weekly message twice.
CREATE TABLE IF NOT EXISTS analytics_alerts (
  guild_id    TEXT NOT NULL,
  kind        TEXT NOT NULL,
  last_sent_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, kind)
);
