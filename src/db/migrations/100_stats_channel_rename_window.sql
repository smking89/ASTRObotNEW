-- Keep the last two rename times per live stats channel. Discord allows two
-- channel renames per ten minutes, so this lets the loop update at the owner's
-- configured interval without exceeding the channel rate limit.
ALTER TABLE stats_channel_renames ADD COLUMN previous_at INTEGER;
