-- Gifts, refunds and coupons for the VIP store.
ALTER TABLE vip_purchases ADD COLUMN gift_to TEXT;
ALTER TABLE vip_purchases ADD COLUMN refunded_at INTEGER;
ALTER TABLE vip_purchases ADD COLUMN coupon_code TEXT;

CREATE TABLE IF NOT EXISTS vip_coupons (
  id         TEXT PRIMARY KEY,
  guild_id   TEXT NOT NULL,
  code       TEXT NOT NULL,
  percent    INTEGER NOT NULL,
  max_uses   INTEGER,
  uses       INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  active     INTEGER NOT NULL DEFAULT 1
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_vip_coupons_code ON vip_coupons (guild_id, code);
