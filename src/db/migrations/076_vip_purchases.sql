-- One row per VIP store purchase. A row is created when the buyer opens a
-- receipt ticket, marked delivered by staff, and expired when a timed role
-- runs out.
CREATE TABLE IF NOT EXISTS vip_purchases (
  id           TEXT PRIMARY KEY,
  guild_id     TEXT NOT NULL,
  item_id      TEXT NOT NULL,
  item_name    TEXT NOT NULL,
  price        INTEGER NOT NULL DEFAULT 0,
  buyer_id     TEXT NOT NULL,
  buyer_name   TEXT,
  role_id      TEXT,
  channel_id   TEXT,
  status       TEXT NOT NULL DEFAULT 'pending',
  created_at   INTEGER NOT NULL,
  delivered_at INTEGER,
  delivered_by TEXT,
  expires_at   INTEGER,
  reminded_at  INTEGER,
  closed_at    INTEGER,
  note         TEXT
);

CREATE INDEX IF NOT EXISTS idx_vip_purchases_guild ON vip_purchases (guild_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vip_purchases_expiry ON vip_purchases (status, expires_at);
