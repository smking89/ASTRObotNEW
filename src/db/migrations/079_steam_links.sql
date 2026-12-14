-- Steam joins Xbox and PlayStation in the link table. SQLite cannot change a
-- CHECK constraint, so the table and its view are rebuilt in place.
DROP VIEW IF EXISTS player_links_any;

CREATE TABLE player_links_new (
  guild_id           TEXT NOT NULL,
  user_id            TEXT NOT NULL,
  platform           TEXT NOT NULL CHECK (platform IN ('xbox', 'playstation', 'steam')),
  gamertag           TEXT NOT NULL,
  external_id        TEXT,
  verified_at        INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
);

INSERT OR IGNORE INTO player_links_new (guild_id, user_id, platform, gamertag, external_id, verified_at)
SELECT guild_id, user_id, platform, gamertag, external_id, verified_at FROM player_links;

DROP TABLE player_links;
ALTER TABLE player_links_new RENAME TO player_links;

CREATE INDEX IF NOT EXISTS idx_player_links_user ON player_links(user_id);
CREATE INDEX IF NOT EXISTS idx_player_links_gamertag ON player_links(gamertag);
CREATE INDEX IF NOT EXISTS idx_player_links_external ON player_links(external_id);

CREATE VIEW player_links_any AS
SELECT l.*
FROM player_links l
WHERE l.rowid = (
  SELECT x.rowid
  FROM player_links x
  WHERE x.user_id = l.user_id
  ORDER BY x.verified_at DESC, x.rowid DESC
  LIMIT 1
);
