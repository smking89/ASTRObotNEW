-- Auction-style shop products.
--
-- A product with mode "auction" gets one row here when the first bid arrives.
-- Bids are held (debited) so a bidder can never bid money they do not have, and
-- the previous high bidder is refunded at once.

CREATE TABLE IF NOT EXISTS shop_auctions (
  id             TEXT PRIMARY KEY,
  guild_id       TEXT NOT NULL,
  product_id     TEXT NOT NULL,
  min_bid        INTEGER NOT NULL,
  high_bid       INTEGER NOT NULL DEFAULT 0,
  high_bidder    TEXT,
  closes_at      INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'open',
  created_at     INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_shop_auctions_open ON shop_auctions(guild_id, status, closes_at);
CREATE INDEX IF NOT EXISTS idx_shop_auctions_product ON shop_auctions(guild_id, product_id, status);
