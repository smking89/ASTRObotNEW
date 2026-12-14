-- A coupon counts once per delivered purchase, even if two staff press
-- Delivered at the same time.
ALTER TABLE vip_purchases ADD COLUMN coupon_counted_at INTEGER;
