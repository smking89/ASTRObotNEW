-- Per-player kit claim times, for the per-kit cooldown on /player-panel.
CREATE TABLE IF NOT EXISTS kit_claims (
  guild_id        TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  kit_key         TEXT NOT NULL,
  last_claimed_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, kit_key)
);
