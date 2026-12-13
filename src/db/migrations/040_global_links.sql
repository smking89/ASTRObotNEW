-- One link per player, shared by every guild the bot serves.
--
-- A player links once. The newest row for that Discord user is the account;
-- each guild reads it through player_links_any when it has no local row.

CREATE INDEX IF NOT EXISTS idx_player_links_user ON player_links(user_id);
CREATE INDEX IF NOT EXISTS idx_player_links_gamertag ON player_links(gamertag);

CREATE VIEW IF NOT EXISTS player_links_any AS
SELECT l.*
FROM player_links l
WHERE l.rowid = (
  SELECT x.rowid
  FROM player_links x
  WHERE x.user_id = l.user_id
  ORDER BY x.verified_at DESC, x.rowid DESC
  LIMIT 1
);
