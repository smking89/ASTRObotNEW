-- Multiple saved home points per player. Existing homes become slot 1.
CREATE TABLE IF NOT EXISTS player_homes_next (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  slot       INTEGER NOT NULL DEFAULT 1,
  x          REAL NOT NULL,
  y          REAL NOT NULL,
  z          REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id, slot)
);

INSERT OR IGNORE INTO player_homes_next (guild_id, user_id, slot, x, y, z, updated_at)
  SELECT guild_id, user_id, 1, x, y, z, updated_at FROM player_homes;

DROP TABLE player_homes;
ALTER TABLE player_homes_next RENAME TO player_homes;
