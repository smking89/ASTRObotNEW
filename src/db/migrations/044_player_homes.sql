-- One saved home point per Discord user per guild, captured from the game
-- position that RCON reports for their linked gamertag.
CREATE TABLE IF NOT EXISTS player_homes (
  guild_id   TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  x          REAL NOT NULL,
  y          REAL NOT NULL,
  z          REAL NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);
