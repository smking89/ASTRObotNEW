-- Last rename per stats channel, so a restart cannot bypass the ten-minute cap.
CREATE TABLE IF NOT EXISTS stats_channel_renames (
  channel_id TEXT PRIMARY KEY,
  renamed_at INTEGER NOT NULL
);
