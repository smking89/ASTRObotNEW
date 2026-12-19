-- Live map messages that the bot edits automatically with fresh heat and clan data.

CREATE TABLE IF NOT EXISTS live_maps (
  guild_id   TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  mode       TEXT NOT NULL DEFAULT 'heatmap' CHECK (mode IN ('heatmap', 'warmap')),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (channel_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_live_maps_guild ON live_maps (guild_id);
