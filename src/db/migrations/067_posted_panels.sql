-- The message id of every posted panel card, so a repair edits the same card.
CREATE TABLE IF NOT EXISTS posted_panels (
  guild_id    TEXT NOT NULL,
  marker      TEXT NOT NULL,
  channel_id  TEXT NOT NULL,
  message_id  TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (guild_id, marker)
);
