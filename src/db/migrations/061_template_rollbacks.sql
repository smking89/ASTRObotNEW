-- Undo copy for one template apply, kept for 24 hours.
CREATE TABLE IF NOT EXISTS template_rollbacks (
  id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  name TEXT,
  payload TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_template_rollbacks_guild ON template_rollbacks (guild_id, expires_at);
