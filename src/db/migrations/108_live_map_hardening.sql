-- Faster lookup and cleanup for live map messages by message id.

CREATE INDEX IF NOT EXISTS idx_live_maps_message ON live_maps (message_id);
