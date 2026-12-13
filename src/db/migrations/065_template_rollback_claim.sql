-- Marks the moment an undo starts. A copy with a claim but no used_at means an
-- undo was interrupted, and the claim is released at the next boot.
ALTER TABLE template_rollbacks ADD COLUMN started_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_template_rollbacks_claim ON template_rollbacks (guild_id, started_at);
