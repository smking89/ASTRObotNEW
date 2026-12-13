-- When settlement claimed an auction. A row left in `settling` after a restart
-- is recovered by the sweep, which reads this timestamp to find stale rows.
ALTER TABLE shop_auctions ADD COLUMN settling_at INTEGER;
