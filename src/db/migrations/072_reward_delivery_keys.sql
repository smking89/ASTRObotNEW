-- One row per reward part that was paid. A retry checks this row first, so a
-- crash between a payment and the grant record cannot pay the same part twice.
CREATE TABLE IF NOT EXISTS reward_delivery_keys (
  key        TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
